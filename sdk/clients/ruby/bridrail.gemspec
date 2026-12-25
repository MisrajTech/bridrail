# frozen_string_literal: true

require_relative "lib/bridrail/operations"

Gem::Specification.new do |spec|
  spec.name = "bridrail"
  spec.version = Bridrail::VERSION
  spec.summary = "Client for the Bridrail gateway: one contract for payment providers in the GCC and Middle East"
  spec.authors = ["BrdgPay"]
  spec.license = "Apache-2.0"
  spec.homepage = "https://rails.brdgpay.com"
  spec.metadata = { "source_code_uri" => "https://github.com/MisrajTech/bridrail", "bug_tracker_uri" => "https://github.com/MisrajTech/bridrail/issues" }
  spec.required_ruby_version = ">= 3.2"
  spec.files = Dir["lib/**/*.rb", "README.md"]
end
