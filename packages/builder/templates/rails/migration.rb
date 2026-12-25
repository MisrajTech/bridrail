# frozen_string_literal: true

class CreateCheckoutTables < ActiveRecord::Migration[8.0]
  def change
    create_table :orders, id: :string do |t|
      # Whole minor units: 15000 is SAR 150.00 and KWD 15.000.
      t.bigint :amount, null: false
      t.string :currency, null: false, limit: 3
      # The customer, the addresses and the lines, in the words of the gateway's client.
      t.json :details, null: false
      t.string :status, null: false, default: "open", index: true
      # Which try this is. It goes up when one has ended, and names the payment at the gateway.
      t.integer :attempt, null: false, default: 1
      t.string :payment_method
      t.string :locale
      t.datetime :started_at
      t.string :payment_id
      t.string :last_payment_id
      t.string :provider
      t.json :next_action
      t.boolean :came_back, null: false, default: false
      t.string :declined
      # The payment that paid for this order. Refunds go back through it.
      t.string :paid_with
      t.bigint :captured, null: false, default: 0
      t.bigint :refunded, null: false, default: 0
      t.boolean :to_ship, null: false, default: false
      t.datetime :paid_at
      t.timestamps
    end
    create_table :order_refunds do |t|
      t.references :order, null: false, type: :string, foreign_key: true
      t.integer :number, null: false
      t.bigint :amount, null: false
      t.string :status, null: false
      t.timestamps
      t.index %i[order_id number], unique: true
    end
    # What a person has to look at.
    create_table :payment_reviews do |t|
      t.references :order, null: false, type: :string, foreign_key: true
      t.string :payment_id, null: false
      t.string :reason, null: false
      t.timestamps
      t.index %i[order_id payment_id reason], unique: true
    end
  end
end
