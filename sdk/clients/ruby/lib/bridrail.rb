# frozen_string_literal: true

require "json"
require "net/http"
require "openssl"
require "uri"
require_relative "bridrail/operations"

# One contract for payment providers in the GCC and Middle East, over the Bridrail gateway.
module Bridrail
  # What went wrong, and what to do now. `outcome` "unknown" means the money may have moved: do not pay
  # again; look first.
  class PaymentError < StandardError
    attr_reader :status, :code, :outcome, :retryable, :next_step, :approval_request, :details

    def initialize(status, details)
      super(details[:message] || "Unknown error")
      @status = status
      @details = details
      @code = details[:code] || "unknown_error"
      @outcome = details[:outcome] || (status&.between?(400, 499) ? "not_processed" : "unknown")
      @retryable = details[:retryable] || false
      @next_step = details[:next_step]
      @approval_request = details[:approval_request]
    end
  end

  # The webhook is not genuine. Answer 401 and ignore its content.
  class WebhookError < StandardError; end

  # Talks to a gateway. Nothing is retried: sending the same request again is safe, and returns the first
  # result. Safe to share between threads.
  class Client
    include Operations

    def initialize(url: ENV.fetch("BRIDRAIL_URL", "http://127.0.0.1:8080"), key: ENV["BRIDRAIL_KEY"], timeout: 60)
      raise ArgumentError, "Pass a key, or set BRIDRAIL_KEY" if key.to_s.empty?

      @url = url.chomp("/")
      @key = key
      @timeout = timeout
    end

    # Leaves out the key.
    def inspect = "#<Bridrail::Client url=#{@url.inspect}>"

    private

    def call(method, path, input)
      fields = Wire.out(input)
      path = path.gsub(/\{(\w+)\}/) do
        value = fields.delete(Regexp.last_match(1)).to_s
        raise ArgumentError, "#{Wire.snake(Regexp.last_match(1))} is required" if value.empty?

        URI.encode_uri_component(value)
      end
      get = method == "GET"
      path += "?#{URI.encode_www_form(fields)}" if get && fields.any?
      uri = URI(@url + path)
      request = (get ? Net::HTTP::Get : Net::HTTP::Post).new(uri)
      request["authorization"] = "Bearer #{@key}"
      request["accept"] = "application/json"
      request["user-agent"] = "bridrail-ruby/#{VERSION}"
      unless get
        request["content-type"] = "application/json"
        request.body = JSON.generate(fields)
      end
      # Net::HTTP repeats some requests by itself unless told not to.
      answer = Net::HTTP.start(uri.host, uri.port, use_ssl: uri.scheme == "https", open_timeout: 10, read_timeout: @timeout, max_retries: 0) { |http| http.request(request) }
      read(answer)
    rescue SystemCallError, SocketError, IOError, Timeout::Error, OpenSSL::SSL::SSLError => e
      raise PaymentError.new(nil, code: "gateway_unreachable", message: "No answer from the gateway: #{e.message}", outcome: get ? "not_processed" : "unknown",
                                  next_step: "Send the same request again. If the first one arrived, the gateway returns its result.")
    end

    def read(answer)
      status = answer.code.to_i
      content = begin
        JSON.parse(answer.body.to_s)
      rescue JSON::ParserError
        nil
      end
      raise PaymentError.new(status, code: "invalid_answer", message: "The gateway answered #{status} without JSON", outcome: "unknown") unless content.is_a?(Hash)
      return Wire.in(content) if status.between?(200, 299)

      raise PaymentError.new(status, Wire.in(content["error"] || {}))
    end
  end

  # The event the gateway forwarded, or a WebhookError. Pass the body exactly as it arrived and the
  # `X-Bridrail-Signature` header. Handle each event id once: providers deliver again.
  def self.verify_webhook(body, signature, secret, tolerance: 300, now: Time.now.to_i)
    raise ArgumentError, "The webhook secret must have at least 16 characters" if secret.to_s.bytesize < 16

    match = /\At=(\d{1,12}),v1=([0-9a-f]{64})\z/.match(signature.to_s) or raise WebhookError, "The signature is missing or malformed"
    expected = OpenSSL::HMAC.hexdigest("SHA256", secret, "#{match[1]}.".b + body.b)
    raise WebhookError, "The signature does not match" unless OpenSSL.fixed_length_secure_compare(expected, match[2])
    raise WebhookError, "The webhook is too old" if (now - match[1].to_i).abs > tolerance

    Wire.in(JSON.parse(body))
  end

  # snake_case here, camelCase in the contract.
  module Wire
    module_function

    def camel(name) = name.to_s.gsub(/_(\w)/) { Regexp.last_match(1).upcase }
    def snake(name) = name.gsub(/[A-Z]/) { |letter| "_#{letter.downcase}" }

    def out(value)
      case value
      when Hash then value.compact.to_h { |name, item| [camel(name), OPAQUE.include?(camel(name)) ? item : out(item)] }
      when Array then value.map { |item| out(item) }
      else value
      end
    end

    def in(value)
      case value
      when Hash then value.to_h { |name, item| [snake(name).to_sym, OPAQUE.include?(name) ? item : self.in(item)] }
      when Array then value.map { |item| self.in(item) }
      else value
      end
    end
  end
  private_constant :Wire
end
