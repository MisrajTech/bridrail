# frozen_string_literal: true

# Stands in for the CSRF token: a page of someone else's cannot send JSON here, and a browser says where a request comes from.
module OwnPages
  private

  def only_own_pages
    own = URI(Checkout.base)
    origin = request.headers["Origin"]
    expected = "#{own.scheme}://#{own.host}#{":#{own.port}" unless own.port == own.default_port}"
    render json: { error: "forbidden" }, status: :forbidden unless request.media_type == "application/json" && [nil, expected].include?(origin)
  end
end
