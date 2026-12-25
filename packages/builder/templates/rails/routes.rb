# frozen_string_literal: true

# In config/routes.rb: `draw(:checkout)`.
scope "/api/checkout" do
  get "session", to: "checkouts#session_state"
  get "status", to: "checkouts#status"
  post "pay", to: "checkouts#pay"
  match "return", to: "checkouts#come_back", via: %i[get post]
  post "webhook", to: "checkouts#webhook"
end
scope "/api/staff/orders" do
  get "/", to: "staff_orders#index"
  post ":id/refunds", to: "staff_orders#refund"
end
#@if pages

# Every order and every staff page is the same HTML file, whose script reads the address.
website = ->(_env) { [200, { "content-type" => "text/html; charset=utf-8" }, [Rails.public_path.join("index.html").read]] }
get "/orders/:id", to: website
get "/staff/:page", to: website
#@end
