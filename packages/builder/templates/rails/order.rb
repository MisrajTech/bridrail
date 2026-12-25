# frozen_string_literal: true

# One order, and what is known about its payment. Change it only through the methods below, and keep the conditions in each
# `where`: they are what keeps two servers, or a slow answer, from paying or shipping twice.
class Order < ApplicationRecord
  # Nobody has paid yet, as far as we know.
  UNPAID = %w[open processing failed unresolved].freeze
  # No call of the gateway takes this long. Whoever began and was silent for longer has died.
  ABANDONED = 2.minutes
  # How long a payment page is taken to be open. Providers keep theirs for longer.
  PAGE_OPEN = 10.minutes

  class NotRefundable < StandardError; end

  has_many :order_refunds, dependent: :restrict_with_exception
  has_many :payment_reviews, dependent: :restrict_with_exception

  # The number cannot be guessed, because whoever has it can open the order.
  before_create { self.id ||= "o_#{SecureRandom.hex(12)}" }

  scope :to_ship, -> { where(to_ship: true, status: "paid").order(:paid_at) }
  # A payment was started, and its end is not known.
  scope :to_settle, -> { where(status: %w[open processing unresolved]).where.not(payment_id: nil).order(:created_at).limit(200) }

  # The customer can still be led back to the payment page, instead of to a second one.
  def page_open? = next_action.present? && !came_back && started_at > PAGE_OPEN.ago

  # True for the one caller that may ask for a payment. A try that was begun and abandoned is taken up as it was.
  def claim_attempt(payment_method, locale)
    claim = { started_at: Time.current, status: "open", declined: nil }
    free = self.class.where(id:, status: %w[open failed], payment_id: nil)
    claimed = free.where(started_at: nil).update_all(**claim, payment_method:, locale:) == 1 ||
              free.where(started_at: ...ABANDONED.ago).update_all(claim) == 1
    reload
    claimed
  end

  # Before the customer leaves to pay.
  def save_started(payment)
    change({ attempt: }, payment_id: payment[:id], provider: payment[:provider], next_action: payment[:next_action], came_back: false)
  end

  # The provider certainly made no payment. The next try gets a name of its own.
  def release_attempt = change({ attempt:, payment_id: nil }, started_at: nil, attempt: attempt + 1)

  # The gateway was not reached. The next press sends the very same try again.
  def repeat_attempt = change({ attempt:, payment_id: nil }, started_at: Time.at(0))

  # This payment is over. A slow look at an old payment must not erase a newer one, so it names the payment it means.
  def end_attempt(payment_id, status:, declined: nil)
    change({ payment_id:, status: %w[open processing failed] },
           status:, declined:, attempt: attempt + 1, last_payment_id: payment_id, payment_id: nil, next_action: nil, started_at: nil)
  end

  # True for the one call that turns the order to paid. "Paid" and "to ship" are one write, so that a paid order cannot be
  # forgotten.
  def mark_paid(payment_id, captured)
    change({ status: UNPAID, paid_with: nil }, status: "paid", paid_with: payment_id, captured:, to_ship: true, paid_at: Time.current)
  end

  def mark_processing = change({ status: %w[open failed] }, status: "processing")
  def mark_refunded = change({ status: [*UNPAID, "paid"] }, status: "refunded")

  # Nobody may pay again until a person has looked. A paid order stays paid. Send this to whoever looks after payments.
  def mark_unresolved(payment_id, reason)
    change({ status: UNPAID }, status: "unresolved")
    review = PaymentReview.create_or_find_by!(order_id: id, payment_id:, reason:)
    Rails.logger.error("For a person: #{id} #{payment_id} #{reason}") if review.previously_new_record?
  end

  # Writes a refund down before it is sent. The same number is the same refund, and then the second value is true. Without
  # an amount, everything that is left goes back. The order is locked meanwhile, so two refunds at once cannot return more
  # than was taken.
  def start_refund(number, amount = nil)
    with_lock do
      known = order_refunds.find_by(number:)
      next [known, true] if known
      raise NotRefundable, "Only a paid order can be refunded" if paid_with.nil?

      left = captured - refunded
      amount ||= left
      raise NotRefundable, "Cannot return #{amount}: #{left} is left" unless amount.positive? && amount <= left

      refund = order_refunds.create!(number:, amount:, status: "started")
      count_refunds
      [refund, false]
    end
  end

  def finish_refund(refund, status)
    with_lock do
      refund.update!(status:)
      count_refunds
    end
    refund
  end

  private

  # One write, if its conditions hold. Says whether they did.
  def change(conditions, **values)
    changed = self.class.where(id:, **conditions).update_all(values) == 1
    reload
    changed
  end

  # Everything but a refused refund counts as money that went back. An order that got all of it back is not shipped.
  def count_refunds
    total = order_refunds.where.not(status: "failed").sum(:amount)
    update!(refunded: total, status: total >= captured ? "refunded" : "paid")
  end
end
