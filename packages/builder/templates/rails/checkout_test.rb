# frozen_string_literal: true

require "test_helper"

# The whole life of an order, against a gateway of its own that only knows the practice provider "mock":
#
#   npm test --prefix gateway
#
# It takes no money and contacts nobody. The last two digits of an amount choose what happens: 01 declines, 92 never answers,
# and anything else is paid.
class CheckoutTest < ActionDispatch::IntegrationTest
  setup do
    # The practice provider only has cards.
    @settings = Checkout.settings.dup
    Checkout.settings.merge!("country" => "__TEST_COUNTRY__", "methods" => [{ "id" => "card", "includes" => [] }])
    @checkout = Checkout.new
  end
  teardown { Checkout.settings.replace(@settings) }

  def new_order(amount = __AMOUNT__)
    Order.create!(amount:, currency: "__TEST_CURRENCY__", details: { items: [{ name: "Test item", quantity: 1, unit_amount: amount }] })
  end

  def pay(order, **more)
    post "/api/checkout/pay", params: { order: order.id, method: "card", locale: "en", **more }, as: :json
    order.reload
    response.parsed_body
  end

  def come_back(order)
    get "/api/checkout/return", params: { order: order.id }
    order.reload
  end

  def shipped
    sent = []
    @checkout.ship_paid_orders { |order| sent << order.id }
    sent
  end

  test "pay, come back, and ship once" do
    order = new_order
    get "/api/checkout/session", params: { order: order.id }
    assert_equal ["open", true], response.parsed_body.values_at("status", "testMode")
    assert_equal "redirect", pay(order)["next"]["type"]
    come_back(order)
    assert_equal [303, "#{Checkout.base}/orders/#{order.id}"], [response.status, response.location]
    assert_equal ["paid", __AMOUNT__], [order.status, order.captured]

    @checkout.ship_paid_orders { raise "warehouse down" }
    assert_equal [order.id], shipped, "it stayed on the list"
    assert_equal [], shipped, "and is shipped once"
    assert_equal({ "status" => "paid" }, pay(order), "a paid order cannot be paid again")
  end

  test "the amount comes from the order" do
    order = new_order
    pay(order, amount: 1)
    assert_equal [409, nil], [response.status, order.started_at]
  end

  test "only one caller may start a payment" do
    order = new_order
    assert order.claim_attempt("card", "en")
    assert_not order.claim_attempt("card", "en")
    pay(order)
    assert_equal 409, response.status
  end

  test "a lost answer" do
    order = new_order(__LOST__)
    2.times { assert_equal({ "status" => "unresolved" }, pay(order), "nobody may pay again") }
    assert_equal [1, []], [order.attempt, shipped]
    assert_equal 1, PaymentReview.where(order_id: order.id).count
  end

  test "a declined card can be tried again" do
    order = new_order(__DECLINED__)
    pay(order)
    come_back(order)
    assert_equal ["failed", 2, nil], [order.status, order.attempt, order.payment_id]
    assert_equal "open", pay(order)["status"]
  end

  test "webhooks" do
    order = new_order
    pay(order)
    # Spaces that a parser would not give back.
    body = JSON.pretty_generate(id: "event-1", type: "payment.succeeded", provider: "mock", payment: { id: order.payment_id })
    deliver = lambda do |secret|
      now = Time.now.to_i
      signature = OpenSSL::HMAC.hexdigest("SHA256", secret, "#{now}.#{body}")
      post "/api/checkout/webhook", params: body, headers: { "Content-Type" => "application/json", "X-Bridrail-Signature" => "t=#{now},v1=#{signature}" }
      response.status
    end
    assert_equal [401, "open"], [deliver.call("somebody-elses-secret"), order.reload.status]
    assert_equal [204, 204], Array.new(2) { deliver.call(ENV.fetch("WEBHOOK_FORWARD_SECRET")) }
    assert_equal ["paid", [order.id]], [order.reload.status, shipped]
  end

  test "another amount goes to a person" do
    order = new_order
    gateway = Bridrail::Client.new
    payment = gateway.create_payment(amount: 100, currency: "__TEST_CURRENCY__", reference: order.id)
    @checkout.settle(order, gateway.get_payment(payment_id: payment[:id]))
    assert_equal ["unresolved", []], [order.status, shipped]
  end

  test "refunds are sent once and never exceed what was taken" do
    order = new_order
    assert_raises(Order::NotRefundable) { @checkout.refund(order, 1) }
    pay(order)
    come_back(order)
    2.times { assert_equal({ number: 1, amount: 1000, status: "succeeded" }, @checkout.refund(order, 1, 1000)) }
    assert_equal 1000, order.reload.refunded
    assert_raises(Order::NotRefundable) { @checkout.refund(order, 2, __AMOUNT__) }
    @checkout.refund(order, 2)
    assert_equal ["refunded", []], [order.reload.status, shipped], "a refunded order is not shipped"
  end

  test "the staff pages are closed" do
    order = new_order
    get "/api/staff/orders"
    assert_equal 403, response.status
    assert_equal order.id, StaffOrdersController.row(order)[:reference]
    assert_operator StaffOrdersController.since("today"), :<=, Time.current
  end
end
