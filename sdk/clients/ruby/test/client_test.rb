# frozen_string_literal: true

# The scenario every client passes, against a real gateway: node scripts/test-clients.mjs ruby
require "minitest/autorun"
require "bridrail"

class ClientTest < Minitest::Test
  RUN = "#{ENV.fetch("BRIDRAIL_RUN")}-rb"

  def setup = @client = Bridrail::Client.new

  def fails(code, &work)
    error = assert_raises(Bridrail::PaymentError, &work)
    assert_equal code, error.code
    error
  end

  def test_discovers_and_simulates
    assert_includes @client.list_providers(country: "SA", payment_method: "mada")[:providers].map { |provider| provider[:id] }, "moyasar"
    simulation = @client.simulate_payment(amount: 15_000, currency: "SAR", reference: "#{RUN}-s", customer: { first_name: "Noura" })
    assert_equal [true, "mock", "allowed"], [simulation[:accepted], simulation[:provider], simulation[:policy][:decision]]
  end

  def test_takes_and_returns_a_payment
    order = { amount: 15_000, currency: "SAR", reference: "#{RUN}-1", description: "طلب رقم ١" }
    created = @client.create_payment(**order)
    assert_equal "requires_action", created[:status]
    assert created[:next_action][:url].start_with?("https://")
    again = @client.create_payment(**order)
    assert_equal [created[:id], true], [again[:id], again[:replayed]]
    assert_equal "succeeded", @client.get_payment(payment_id: created[:id])[:status]
    assert_equal 5000, @client.refund_payment(payment_id: created[:id], amount: 5000)[:amount]
    held = @client.create_payment(**order, reference: "#{RUN}-2", capture: false)
    assert_equal 10_000, @client.capture_payment(payment_id: held[:id], amount: 10_000)[:amount]
  end

  def test_errors_say_what_happened
    order = { currency: "SAR", reference: "#{RUN}-3" }
    assert_equal 400, fails("invalid_request") { @client.create_payment(amount: 0, **order) }.status
    lost = fails("ambiguous_outcome") { @client.create_payment(amount: 15_092, **order) }
    assert_equal "unknown", lost.outcome
    refute_nil lost.next_step
    agent = Bridrail::Client.new(key: ENV.fetch("BRIDRAIL_AGENT_KEY"))
    fails("limit_exceeded") { agent.create_payment(amount: 99_999, currency: "SAR", reference: "#{RUN}-4") }
    nobody = Bridrail::Client.new(url: "http://127.0.0.1:1", key: "k")
    assert_equal "unknown", fails("gateway_unreachable") { nobody.create_payment(amount: 1, **order) }.outcome
    assert_equal "not_processed", fails("gateway_unreachable") { nobody.get_payment(payment_id: "x") }.outcome
    refute_includes @client.inspect, ENV.fetch("BRIDRAIL_KEY")
  end

  SECRET = "forwarding-secret-0123456789"
  BODY = '{"id":"evt-1","type":"payment.succeeded","provider":"mock","payment":{"id":"mock:1","provider":"mock","status":"succeeded","description":"طلب"}}'
  SIGNATURE = "t=1767225600,v1=64a9b17233609d67bd0789adad1cb2725e4a53622c70a46c76c8f82c2045dc8f"
  NOW = 1_767_225_700

  def test_webhooks
    assert_equal "payment.succeeded", Bridrail.verify_webhook(BODY, SIGNATURE, SECRET, now: NOW)[:type]
    [["#{BODY} ", SIGNATURE, NOW], [BODY, SIGNATURE, NOW + 3600], [BODY, nil, NOW], [BODY, "t=1,v1=0", NOW], [BODY, "#{SIGNATURE}\n", NOW], [BODY, SIGNATURE.sub("5600", "5601"), NOW]].each do |body, signature, now|
      assert_raises(Bridrail::WebhookError) { Bridrail.verify_webhook(body, signature, SECRET, now: now) }
    end
    assert_raises(ArgumentError) { Bridrail.verify_webhook(BODY, SIGNATURE, "") }
  end
end
