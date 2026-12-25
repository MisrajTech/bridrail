# frozen_string_literal: true

# What the people who run the shop may see and do.
class StaffOrdersController < ActionController::API
  include OwnPages

  FILTERS = %w[all open processing paid failed unresolved refunded].freeze
  DAYS = { "today" => 0, "week" => 6, "month" => 29 }.freeze

  before_action { render(json: { error: "forbidden" }, status: :forbidden) unless staff? }
  before_action :only_own_pages, only: :refund
  after_action { response.headers["Cache-Control"] = "no-store" }

  def index
    filter = params.fetch(:filter, "all")
    return render(json: { error: "unknown_filter" }, status: :bad_request) unless FILTERS.include?(filter)

    orders = Order.where(created_at: self.class.since(params[:period])..).order(created_at: :desc).limit(200)
    orders = orders.where(status: filter) unless filter == "all"
    render json: { orders: orders.map { |order| self.class.row(order) } }
  end

  def refund
    number, amount = params.values_at(:number, :amount)
    return render(json: { error: "number_required" }, status: :bad_request) unless number.is_a?(Integer) && number.positive? && (amount.nil? || amount.is_a?(Integer))

    render json: { refund: Checkout.new.refund(Order.find(params[:id]), number, amount) }
  rescue Order::NotRefundable => e
    render json: { error: e.message }, status: :conflict
  rescue Bridrail::PaymentError => e
    render json: { error: e.code }, status: :bad_gateway
  end

  # Only what the pages show. Names, addresses and phone numbers stay here.
  def self.row(order)
    {
      reference: order.id, status: order.status, amount: order.amount, currency: order.currency, method: order.payment_method, provider: order.provider,
      createdAt: order.created_at.utc.iso8601, paidAt: order.paid_at&.utc&.iso8601, refunded: order.refunded,
      attempts: order.payment_id || order.paid_with ? order.attempt : order.attempt - 1
    }
  end

  # Midnight, as many days ago, where the shop is.
  def self.since(period)
    DAYS.key?(period) ? Time.find_zone!("__TIME_ZONE__").now.beginning_of_day - DAYS[period].days : Time.at(0)
  end

  private

  # Who may see every order and send money back. Nobody, until you write it: look at the session or the token of the request,
  # and return true only for your own staff.
  def staff? = false
end
