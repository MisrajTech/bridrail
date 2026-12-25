# frozen_string_literal: true

# The routes that the page talks to. ActionController::API has no CSRF token: these take JSON from the shop's own pages only.
class CheckoutsController < ActionController::API
  include OwnPages

  before_action :find_order, except: %i[pay webhook]
  before_action :only_own_pages, only: :pay
  after_action { response.headers["Cache-Control"] = "no-store" }

  def session_state = render(json: checkout.session(@order))

  def status
    checkout.look(@order)
    render json: checkout.status_of(@order)
  end

  def pay
    @order = Order.find_by(id: params[:order].to_s) or return render(json: { error: "not_found" }, status: :not_found)
    code, answer = checkout.pay(@order, params[:method].to_s, locale: params[:locale], seen: params[:amount])
    render json: answer, status: code
  end

  # Coming back proves nothing, so the provider is asked. Some providers send the customer back with a POST.
  def come_back
    @order.update!(came_back: true)
    checkout.look(@order)
    redirect_to "#{Checkout.base}/orders/#{@order.id}", status: :see_other, allow_other_host: true
  end

  # From the gateway. The signature covers the raw body, so nothing reads it first. An exception answers 500, and then the
  # provider delivers again.
  def webhook
    event = Bridrail.verify_webhook(request.raw_post, request.headers["X-Bridrail-Signature"], ENV.fetch("WEBHOOK_FORWARD_SECRET"))
    checkout.receive(event)
    head :no_content
  rescue Bridrail::WebhookError
    head :unauthorized
  end

  private

  def checkout = @checkout ||= Checkout.new

  # If your order numbers can be guessed, check here that the order belongs to the customer who asks.
  def find_order
    @order = Order.find_by(id: params[:order].to_s) or render(json: { error: "not_found" }, status: :not_found)
  end
end
