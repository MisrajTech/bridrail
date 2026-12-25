# frozen_string_literal: true

# A very small Rails for test/prove.ts, where rubygems.org cannot be reached: just the methods that the generated files use,
# with the tables in memory. It shows that the files run, not that they run in Rails itself.
#   ruby run.rb <project> <the Ruby client>
require "json"
require "logger"
require "minitest"
require "pathname"
require "securerandom"
require "time"
PROJECT, CLIENT = ARGV
$LOAD_PATH.unshift("#{CLIENT}/lib", __dir__)
require "bridrail"

class Integer
  def minutes = self * 60
  def days = self * 86_400
  def ago = Time.now - self
end
class Object
  def present? = !(nil? || (respond_to?(:empty?) && empty?))
end
module Enumerable; def exclude?(one) = !include?(one); end
class Array; def exclude?(one) = !include?(one); end
class String; def first(count) = self[0, count]; end
class Hash; def symbolize_keys = transform_keys(&:to_sym); end
class Time
  def self.current = now
  Zone = Struct.new(:name) { def now = Time.now }
  def self.find_zone!(name) = Zone.new(name)
  def beginning_of_day = Time.new(year, month, day)
end
module Rails
  def self.logger = @logger ||= Logger.new(File::NULL)
  def self.root = Pathname.new(PROJECT)
  def self.public_path = root.join("public")
end

class Relation
  include Enumerable
  def initialize(model, tests = [], sort = nil, most = nil) = (@model, @tests, @sort, @most = model, tests, sort, most)
  def where(conditions = nil) = conditions ? self.class.new(@model, @tests + [[conditions, true]], @sort, @most) : Not.new(self)
  def without(conditions) = self.class.new(@model, @tests + [[conditions, false]], @sort, @most)
  Not = Struct.new(:relation) { def not(**conditions) = relation.without(conditions) }
  def order(by) = self.class.new(@model, @tests, by, @most)
  def limit(count) = self.class.new(@model, @tests, @sort, count)
  def rows
    found = @model.table.select { |row| @tests.all? { |conditions, wanted| conditions.all? { |name, value| fits(row.fetch(name), value) == wanted } } }
    name, direction = @sort.is_a?(Hash) ? @sort.first : [@sort, :asc]
    found = found.sort_by { |row| row[name] } if name
    found = found.reverse if direction == :desc
    @most ? found.first(@most) : found
  end
  def fits(value, wanted)
    case wanted
    when Array then wanted.include?(value)
    when Range then !value.nil? && wanted.cover?(value)
    else value == wanted
    end
  end
  def each(&) = rows.map { |row| @model.wrap(row) }.each(&)
  def find_by(**conditions) = where(conditions).first
  def update_all(values) = rows.each { |row| values.each { |name, value| row.key?(name) or raise "no column #{name}"; row[name] = @model.cast(name, value) } }.size
  def sum(name) = rows.sum { |row| row[name] }
  def count = rows.size
  def create!(**values) = @model.create!(**@tests.map(&:first).reduce({}, :merge), **values)
end

class ApplicationRecord
  class << self
    attr_accessor :columns, :before
    def table = (@table ||= [])
    def clear = @table = []
    def table_name = "#{name.gsub(/([a-z])([A-Z])/, '\1_\2').downcase}s"
    def cast(name, value) = columns.dig(name, :type) == :json && value ? JSON.parse(JSON.generate(value)) : value
    def wrap(row) = allocate.tap { |record| record.row = row; record.reload }
    def has_many(name, **) = define_method(name) { Object.const_get(name.to_s.chomp("s").split("_").map(&:capitalize).join).where({ order_id: id }) }
    def belongs_to(_) = nil
    def before_create(&block) = @before = block
    def scope(name, body) = define_singleton_method(name) { instance_exec(&body) }
    def where(...) = Relation.new(self).where(...)
    def find_by(**c) = where(c).first
    def find(id) = find_by(id:) || raise("not found")
    def create!(**values)
      row = columns.to_h { |name, column| [name, column[:default]] }.merge(created_at: Time.now)
      record = allocate.tap { |one| one.row = row }
      values.each { |name, value| row.key?(name) or raise "no column #{name}"; row[name] = cast(name, value) }
      record.instance_exec(&before) if before
      row[:id] ||= table.size + 1
      columns.each { |name, column| raise "#{name} is null" if column[:null] == false && row[name].nil? }
      table << row
      record.reload
      record.instance_variable_set(:@new, true)
      record
    end
    def create_or_find_by!(**values) = find_by(**values) || create!(**values)
    def method_added(_) = nil
  end
  attr_writer :row
  def reload = (@seen = @row.dup; self)
  def previously_new_record? = @new || false
  def update!(**values) = (values.each { |name, value| @row.key?(name) or raise "no column #{name}"; @row[name] = value }; reload; self)
  def with_lock = (reload; yield)
  def method_missing(name, *args)
    writer = name.end_with?("=")
    key = name.to_s.chomp("=").to_sym
    return super unless @row.key?(key)
    writer ? (@row[key] = args.first) : (@seen || @row)[key]
  end
  def respond_to_missing?(name, all = false) = (@row || {}).key?(name.to_s.chomp("=").to_sym) || super
end

module ActiveRecord
  class Migration
    def self.[](_) = self
    def create_table(name, id: :integer)
      columns = { id: { type: id }, created_at: {} }
      table = Object.new
      %i[bigint string json integer datetime boolean].each { |type| table.define_singleton_method(type) { |column, null: true, default: nil, **| columns[column] = { type:, null:, default: } } }
      table.define_singleton_method(:references) { |to, null:, **| columns[:"#{to}_id"] = { type: :string, null: } }
      table.define_singleton_method(:timestamps) {}
      table.define_singleton_method(:index) { |*, **| }
      yield table
      Object.const_get(name.to_s.chomp("s").split("_").map(&:capitalize).join).columns = columns
    end
  end
end

module ActionController
  class API
    class Headers < Hash; end
    Answer = Struct.new(:status, :body, :headers, :location) { def parsed_body = JSON.parse(body) }
    CODES = { not_found: 404, forbidden: 403, bad_request: 400, conflict: 409, bad_gateway: 502, no_content: 204, unauthorized: 401, see_other: 303 }.freeze
    class << self
      def filters = @filters ||= { before: [], after: [] }
      def before_action(name = nil, only: nil, except: nil, &block) = filters[:before] << [name || block, only && [*only], except && [*except]]
      def after_action(&block) = filters[:after] << [block, nil, nil]
    end
    attr_reader :request, :response, :params
    def initialize(request, params) = (@request, @params, @response = request, params, Answer.new(nil, "", {}, nil))
    def render(json:, status: 200) = answer(status, JSON.generate(json))
    def head(status) = answer(status, "")
    def redirect_to(address, status:, allow_other_host:) = (allow_other_host; @response.location = address; answer(status, ""))
    def answer(status, body) = (raise "answered twice" if @response.status; @response.status = CODES.fetch(status, status); @response.body = body; true)
    def run(action)
      steps = ->(kind) { self.class.filters[kind].select { |_, only, except| (only.nil? || only.include?(action)) && (except.nil? || !except.include?(action)) }.map(&:first) }
      steps.(:before).each { |step| break if @response.status; step.is_a?(Symbol) ? send(step) : instance_exec(&step) }
      public_send(action) unless @response.status
      steps.(:after).each { |step| instance_exec(&step) }
      @response
    end
  end
end

ROUTES = [] # rubocop:disable Style/MutableConstant
class Mapper
  def scope(path) = (@base = path; yield; @base = "")
  def match(path, to:, via:) = via.each { |verb| ROUTES << [verb, "#{@base}/#{path}".squeeze("/").chomp("/"), to] }
  def get(path, to:) = match(path, to:, via: [:get])
  def post(path, to:) = match(path, to:, via: [:post])
end

module ActionDispatch
  class IntegrationTest < Minitest::Test
    attr_reader :response
    def self.setup(&block) = define_method(:setup) { [Order, OrderRefund, PaymentReview].each(&:clear); instance_exec(&block) }
    def self.teardown(&block) = define_method(:teardown, &block)
    def self.test(name, &) = define_method("test_#{name.gsub(/\W+/, '_')}", &)
    def assert_not(value) = refute(value)
    Request = Struct.new(:raw_post, :headers, :media_type)
    def get(path, params: {}, headers: {}) = ask(:get, path, params, headers, "")
    def post(path, params: {}, headers: {}, as: nil)
      return ask(:post, path, params, { "Content-Type" => "application/json", **headers }, JSON.generate(params)) if as == :json
      ask(:post, path, JSON.parse(params), headers, params)
    end
    def ask(verb, path, params, headers, body)
      route = ROUTES.find { |one, pattern, _| one == verb && path.match?(/\A#{pattern.gsub(/:\w+/, '[^/]+')}\z/) }
      _, pattern, to = route || raise("no route #{verb} #{path}")
      controller, action = to.split("#")
      parts = pattern.split("/").zip(path.split("/")).select { |name, _| name.start_with?(":") }.to_h { |name, value| [name.delete(":").to_sym, value] }
      type = Object.const_get("#{controller.split('_').map(&:capitalize).join}Controller")
      @response = type.new(Request.new(body, headers, headers["Content-Type"]), params.transform_keys(&:to_sym).merge(parts)).run(action.to_sym)
    end
  end
end

files = %w[app/models/order_refund.rb app/models/payment_review.rb app/models/order.rb app/services/checkout.rb app/controllers/concerns/own_pages.rb app/controllers/checkouts_controller.rb app/controllers/staff_orders_controller.rb db/migrate/20260101000000_create_checkout_tables.rb]
files.each { |file| load "#{PROJECT}/#{file}" }
CreateCheckoutTables.new.change
Mapper.new.instance_eval(File.read("#{PROJECT}/config/routes/checkout.rb"))
load "#{PROJECT}/test/integration/checkout_test.rb"
exit Minitest.run([])
