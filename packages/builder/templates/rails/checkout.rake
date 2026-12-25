# frozen_string_literal: true

namespace :checkout do
  desc "Ships paid orders and settles open ones. Have a scheduler run it every minute"
  task run_jobs: :environment do
    checkout = Checkout.new
    checkout.settle_open_orders
    # Replace this. It has to be safe to repeat: give the order number to the warehouse as its key.
    checkout.ship_paid_orders { |order| Rails.logger.info("Ship #{order.id}") }
  end

  desc "Makes one order to try the checkout with, and prints its address"
  task demo_order: :environment do
    order = Order.create!(
      amount: __AMOUNT__, currency: "__CURRENCY__",
      details: {
        items: [{ name: "Test item", quantity: 1, unit_amount: __AMOUNT__, category: "Other" }],
        # Made up. Your shop sends the customer's own.
        customer: { first_name: "Test", last_name: "Customer", email: "test@example.com", phone: "__PHONE__", registered_at: "2025-01-01" },
        billing: { line1: "Test Street 1", city: "Test City", postal_code: "12211", country: "__COUNTRY__" }
      }
    )
    puts "#{Checkout.base}/orders/#{order.id}"
  end
end
