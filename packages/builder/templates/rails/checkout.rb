# frozen_string_literal: true

# Which ways to pay there are, starting a payment, and what a payment means for its order.
#
# The page talks to this, this talks to the gateway, and the gateway to the payment provider. No card number and no provider
# key ever comes here.
class Checkout
  # After these it is not certain that nothing happened, whatever else the error says.
  UNSURE = %w[provider_error idempotency_in_progress idempotency_conflict].freeze
  # Every try makes a payment at a provider.
  MOST_ATTEMPTS = 20

  def self.settings = @settings ||= JSON.parse(Rails.root.join("config/checkout.json").read)
  def self.base = ENV.fetch("PUBLIC_URL", "__PUBLIC_URL__")

  def initialize(gateway: Bridrail::Client.new, settings: self.class.settings) # BRIDRAIL_URL and BRIDRAIL_KEY
    @gateway = gateway
    @settings = settings
  end

  # What the page needs to know. Nothing about the customer, and no name of a provider.
  def session(order)
    look(order)
    items = (order.details["items"] || []).map { |item| { name: item["name"], quantity: item["quantity"], unitAmount: item["unit_amount"] } }
    {
      order: { id: order.id, amount: order.amount, currency: order.currency, items: },
      **status_of(order),
      methods: @settings["methods"].map { |method| method.except("paymentMethod") },
      testMode: ENV.fetch("PAYMENT_ENVIRONMENT", "sandbox") != "production",
      **@settings["session"].symbolize_keys
    }
  end

  def status_of(order)
    { status: order.status, declined: (order.declined if order.status == "failed") }.compact
  end

  # Starts a payment, or leads back to the page that is still open. The amount is the order's. `seen` is only what the
  # customer was shown. Returns the HTTP status and the answer.
  def pay(order, method_id, locale: "en", seen: nil)
    # Look before a second attempt: the customer may have paid on the page they left. If nobody can say, nobody pays.
    begin
      look(order, strict: true)
    rescue Bridrail::PaymentError
      return [200, { status: "processing" }]
    end
    return [200, { status: order.status }] unless %w[open failed].include?(order.status)
    return [409, { error: "changed" }] if seen && seen != order.amount
    return [409, { error: "method_unavailable" }] unless method_named(method_id)

    if order.payment_id
      return [200, started(order)] if order.payment_method == method_id && order.page_open?

      order.end_attempt(order.payment_id, status: "open")
    end
    return [409, { error: "none" }] if order.attempt > MOST_ATTEMPTS
    # The order is the lock: of all who press at this moment, on whatever server, one goes on.
    return [409, { error: "busy" }] unless order.claim_attempt(method_id, locale == "ar" ? "ar" : "en")

    begin
      payment = @gateway.create_payment(**request_for(order))
    rescue Bridrail::PaymentError => e
      return not_started(order, e)
    end
    order.save_started(payment)
    settle(order, payment) unless payment[:next_action]
    [200, order.next_action ? started(order) : { status: order.status }]
  end

  # Asks the provider how the last payment stands, and writes down what that means. `strict` raises when it does not say.
  def look(order, strict: false)
    payment_id = order.payment_id || (order.last_payment_id if order.status == "failed")
    return if payment_id.nil? || %w[paid refunded].include?(order.status)

    settle(order, @gateway.get_payment(payment_id:))
  rescue Bridrail::PaymentError => e
    # A provider that is away must not look like one that says no. The order stays what it is.
    Rails.logger.error("Order #{order.id} could not be checked: #{e.code}")
    raise if strict
  end

  # What a payment means for its order. The return, the webhook and the jobs all end here.
  def settle(order, payment)
    fits = payment[:amount] == order.amount && payment[:currency] == order.currency
    #@if !later
    if payment[:status] == "authorized" && fits && %w[paid refunded].exclude?(order.status)
      # Pay-later companies only reserve the money. This takes it, once, whoever comes first. Until the answer is here the
      # order is being checked, so that nobody can pay again.
      order.mark_processing
      payment = @gateway.capture_payment(payment_id: payment[:id], idempotency_key: "#{order.id}/capture-#{payment[:id]}".first(200))
    end
    taken = %w[succeeded partially_refunded].include?(payment[:status])
    #@else
    # Reserved money counts as paid here: it is taken when the parcel leaves. See ship_paid_orders.
    taken = %w[succeeded partially_refunded authorized].include?(payment[:status])
    #@end
    return if taken && fits && order.mark_paid(payment[:transaction_id] || payment[:id], order.amount)

    case payment[:status]
    when "succeeded", "partially_refunded", "authorized" then unexplained(order, payment)
    when "refunded" then order.mark_refunded
    when "processing", "unknown" then order.mark_processing
    when "failed", "canceled", "expired", "voided"
      order.end_attempt(payment[:id], status: "failed", declined: payment.dig(:failure, :reason) || payment.dig(:failure, :code))
    end
  end

  # A genuine webhook. It is only a hint: they come late and out of order, so the provider is asked again.
  def receive(event)
    return unless event[:payment]

    payment = @gateway.get_payment(payment_id: event[:payment][:id])
    reference = payment[:reference] || event[:payment][:reference]
    return if reference.nil?

    order = Order.find_by(id: reference)
    return settle(order, payment) if order

    Rails.logger.error("#{payment[:provider]} reports a payment for an order this shop does not know: #{reference}")
  end

  # Returns money. `number` counts the refunds you decided on for this order, and each one is sent once. `amount` is in whole
  # minor units; without it, everything that is left goes back.
  def refund(order, number, amount = nil)
    refund, known = order.start_refund(number, amount)
    # "started" without an end: somebody is sending it now, or was cut off. The money may be on its way.
    return { number:, amount: refund.amount, status: refund.status == "started" ? "unknown" : refund.status } if known

    begin
      sent = @gateway.refund_payment(payment_id: order.paid_with, amount: refund.amount, idempotency_key: "#{order.id}/refund-#{number}")
      status = sent[:status]
    rescue Bridrail::PaymentError => e
      # Unless it is certain that nothing happened, the money may be on its way back. Look in the provider's dashboard before
      # anybody refunds again.
      status = certain?(e) ? "failed" : "unknown"
      failure = e
    end
    order.finish_refund(refund, status)
    raise failure if status == "failed" && failure

    { number:, amount: refund.amount, status: }
  end

  # If the warehouse is down, the order stays on the list, and the next run tries again. The block has to be safe to repeat:
  # give the order number to the warehouse and to the e-mail service as their key.
  def ship_paid_orders
    Order.to_ship.each do |order|
      #@if later
      take_reserved(order)
      #@end
      yield order
      order.update!(to_ship: false)
    rescue StandardError => e
      Rails.logger.error("Not shipped yet: #{order.id}: #{e.message}")
    end
  end

  # For the customer who never came back while no webhook arrived.
  def settle_open_orders = Order.to_settle.each { |order| look(order) }

  private

  def method_named(id) = @settings["methods"].find { |method| method["id"] == id }

  def request_for(order)
    {
      **order.details.symbolize_keys,
      amount: order.amount,
      currency: order.currency,
      reference: order.id,
      return_url: "#{self.class.base}/api/checkout/return?order=#{order.id}",
      locale: order.locale,
      country: @settings["country"],
      payment_method: method_named(order.payment_method)["paymentMethod"],
      # Names this try. Sent again, it is the same payment, even if this server died in between.
      idempotency_key: "#{order.id}/payment-#{order.attempt}"
    }.compact
  end

  # In the names that the page knows: the client writes them the Ruby way.
  def started(order)
    action = order.next_action.transform_keys { |name| name.to_s == "script_url" ? "scriptUrl" : name.to_s }
    { status: "open", next: action, resultUrl: "#{self.class.base}/orders/#{order.id}" }
  end

  def not_started(order, error)
    Rails.logger.error("The payment for order #{order.id} was not started: #{error.code}: #{error.message}")
    if error.code == "gateway_unreachable"
      # Our own gateway. It remembers this try by its key, so the next press sends the same one again.
      order.repeat_attempt
    elsif !certain?(error)
      # The provider may have made a payment. Nobody may pay again, and no other provider is asked.
      order.mark_unresolved("attempt #{order.attempt}", "Nobody knows whether a payment was made")
      return [200, { status: "unresolved" }]
    else
      order.release_attempt
    end
    error.code == "declined" ? [402, { error: "declined" }] : [502, { error: "provider_unavailable" }]
  end

  def certain?(error) = error.outcome == "not_processed" && UNSURE.exclude?(error.code)

  def unexplained(order, payment)
    return if order.paid_with && [payment[:id], payment[:transaction_id]].include?(order.paid_with) # The same payment again.

    order.mark_unresolved(payment[:id], order.paid_with ? "Paid twice. Return this payment" : "Another amount was paid than the order's")
  end
  #@if later

  # Takes the reserved money when the parcel leaves. It looks first, so a repeat takes nothing twice.
  def take_reserved(order)
    payment = @gateway.get_payment(payment_id: order.paid_with)
    payment = @gateway.capture_payment(payment_id: order.paid_with, idempotency_key: "#{order.id}/capture") if payment[:status] == "authorized"
    raise "The money was not taken: the payment is #{payment[:status]}" unless payment[:status] == "succeeded"
  end
  #@end
end
