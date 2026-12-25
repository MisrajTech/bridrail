<?php
// A very small Laravel for test/prove.ts, where Packagist cannot be reached: just the classes that the generated files use,
// on SQLite in memory. It shows that the files run, not that they run in Laravel itself.
//   php run.php <project> <the PHP client>
declare(strict_types=1);

namespace {
    [, $project, $client] = $argv;
    set_error_handler(fn (int $no, string $text, string $file, int $line) => throw new ErrorException($text, 0, $no, $file, $line));
    spl_autoload_register(function (string $class) use ($project, $client): void {
        foreach (['App\\' => "$project/app/", 'Bridrail\\' => "$client/src/", 'Tests\\Feature\\' => "$project/tests/Feature/"] as $prefix => $directory) {
            if (str_starts_with($class, $prefix) && is_file($file = $directory.strtr(substr($class, strlen($prefix)), '\\', '/').'.php')) require $file;
        }
    });
    function app(): Fake\App { return Fake\App::$one; }
    function env(string $name, mixed $otherwise = null): mixed { $value = getenv($name); return $value === false ? $otherwise : $value; }
    function base_path(string $path): string { global $project; return "$project/$path"; }
    function public_path(string $path): string { global $project; return "$project/public/$path"; }
    function config(string|array $key): mixed {
        static $all = []; if ($all === []) $all = ['checkout' => require base_path('config/checkout.php')];
        if (is_array($key)) { foreach ($key as $name => $value) { $at = &$all; foreach (explode('.', $name) as $part) $at = &$at[$part]; $at = $value; unset($at); } return null; }
        return array_reduce(explode('.', $key), fn ($at, $part) => $at[$part] ?? null, $all);
    }
    function abort(int $status, string $message = ''): never { throw new Fake\Http($status, $message); }
    function abort_unless(bool $ok, int $status): void { if (! $ok) abort($status); }
    function response(): Fake\Responses { return new Fake\Responses; }
    function redirect(): Fake\Responses { return new Fake\Responses; }
}
namespace Fake {
    class Http extends \RuntimeException { public function __construct(public int $status, string $message) { parent::__construct($message); } }
    class App {
        public static App $one; private array $made = []; private array $makers = [];
        public function singleton(string $class, \Closure $make): void { $this->makers[$class] = $make; }
        public function make(string $class): object {
            if (isset($this->makers[$class])) return $this->made[$class] ??= $this->makers[$class]($this);
            $constructor = (new \ReflectionClass($class))->getConstructor();
            return new $class(...array_map(fn ($p) => $this->make($p->getType()->getName()), $constructor?->getParameters() ?? []));
        }
        public function forget(): void { $this->made = []; }
    }
    class Responses {
        public function json(mixed $body, int $status = 200, array $headers = []): \Illuminate\Http\JsonResponse { return new \Illuminate\Http\JsonResponse(json_encode($body), $status, $headers); }
        public function noContent(): \Illuminate\Http\Response { return new \Illuminate\Http\Response('', 204, []); }
        public function away(string $to, int $status, array $headers): \Illuminate\Http\RedirectResponse { return new \Illuminate\Http\RedirectResponse('', $status, [...$headers, 'Location' => $to]); }
    }
    class Attributes { public array $all = []; public function set(string $k, mixed $v): void { $this->all[$k] = $v; } public function get(string $k): mixed { return $this->all[$k] ?? null; } }
    class Rows { public function __construct(private array $rows) {} public function all(): array { return $this->rows; } public function map(callable $f): self { return new self(array_map($f, $this->rows)); } }
    class Raw { public function __construct(public string $sql) {} }
    class Query {
        private array $where = []; private array $values = []; private string $tail = '';
        public function __construct(private string $table) {}
        public function where(string $c, mixed $op, mixed $v = null): static { if (func_num_args() === 2) [$op, $v] = ['=', $op]; $this->where[] = "$c $op ?"; $this->values[] = is_bool($v) ? (int) $v : $v; return $this; }
        public function whereIn(string $c, array $v): static { $this->where[] = "$c IN (".implode(',', array_fill(0, count($v), '?')).')'; array_push($this->values, ...$v); return $this; }
        public function whereNull(string $c): static { $this->where[] = "$c IS NULL"; return $this; }
        public function whereNotNull(string $c): static { $this->where[] = "$c IS NOT NULL"; return $this; }
        public function lockForUpdate(): static { return $this; }
        public function orderBy(string $c): static { $this->tail .= " ORDER BY $c"; return $this; }
        public function orderByDesc(string $c): static { $this->tail .= " ORDER BY $c DESC"; return $this; }
        public function limit(int $n): static { $this->tail .= " LIMIT $n"; return $this; }
        private function filter(): string { return $this->where === [] ? '' : ' WHERE '.implode(' AND ', $this->where); }
        private function run(string $sql, array $values): \PDOStatement { $s = \Illuminate\Support\Facades\DB::pdo()->prepare($sql); foreach (array_values($values) as $i => $v) $s->bindValue($i + 1, is_bool($v) ? (int) $v : $v, is_int($v) || is_bool($v) ? \PDO::PARAM_INT : ($v === null ? \PDO::PARAM_NULL : \PDO::PARAM_STR)); $s->execute(); return $s; }
        public function insert(array $row, string $how = 'INSERT'): int { return $this->run("$how INTO $this->table (".implode(',', array_keys($row)).') VALUES ('.implode(',', array_fill(0, count($row), '?')).')', $row)->rowCount(); }
        public function insertOrIgnore(array $row): int { return $this->insert($row, 'INSERT OR IGNORE'); }
        public function update(array $change): int {
            $set = []; $values = [];
            foreach ($change as $c => $v) { if ($v instanceof Raw) $set[] = "$c = $v->sql"; else { $set[] = "$c = ?"; $values[] = $v; } }
            return $this->run("UPDATE $this->table SET ".implode(', ', $set).$this->filter(), [...$values, ...$this->values])->rowCount();
        }
        public function get(string $what = '*'): Rows { return new Rows($this->run("SELECT $what FROM $this->table".$this->filter().$this->tail, $this->values)->fetchAll(\PDO::FETCH_OBJ)); }
        public function first(): ?object { return $this->get()->all()[0] ?? null; }
        public function pluck(string $c): Rows { return $this->get($c)->map(fn ($row) => $row->$c); }
        public function sum(string $c): int { return (int) $this->get("COALESCE(SUM($c), 0) AS s")->all()[0]->s; }
    }
    class Route { public static array $all = []; public array $middleware = []; public function __construct(public array $methods, public string $path, public mixed $to) { self::$all[] = $this; } public function middleware(string $m): static { $this->middleware[] = $m; return $this; } }
}
namespace Illuminate\Support\Facades {
    class DB {
        private static ?\PDO $pdo = null;
        public static function pdo(): \PDO { return self::$pdo ??= new \PDO('sqlite::memory:', options: [\PDO::ATTR_ERRMODE => \PDO::ERRMODE_EXCEPTION]); }
        public static function fresh(): void { self::$pdo = null; }
        public static function table(string $t): \Fake\Query { return new \Fake\Query($t); }
        public static function raw(string $sql): \Fake\Raw { return new \Fake\Raw($sql); }
        public static function transaction(\Closure $work): mixed { $pdo = self::pdo(); $pdo->beginTransaction(); try { $r = $work(); $pdo->commit(); return $r; } catch (\Throwable $e) { $pdo->rollBack(); throw $e; } }
    }
    class Log { public static function error(string $m, array $c = []): void {} public static function info(string $m): void {} }
    class Route {
        public static function get(string $p, mixed $to): \Fake\Route { return new \Fake\Route(['GET'], $p, $to); }
        public static function post(string $p, mixed $to): \Fake\Route { return new \Fake\Route(['POST'], $p, $to); }
        public static function match(array $m, string $p, mixed $to): \Fake\Route { return new \Fake\Route(array_map(strtoupper(...), $m), $p, $to); }
    }
    class Schema { public static function create(string $t, \Closure $f): void { $f($b = new \Illuminate\Database\Schema\Blueprint); DB::pdo()->exec("CREATE TABLE $t (".implode(', ', $b->lines()).')'); } public static function dropIfExists(string $t): void { DB::pdo()->exec("DROP TABLE IF EXISTS $t"); } }
}
namespace Illuminate\Database\Schema {
    class Column { public string $more = ' NOT NULL'; public function __construct(public string $sql) {} public function nullable(): static { $this->more = ''; return $this; } public function default(mixed $v): static { $this->more .= ' DEFAULT '.(is_string($v) ? "'$v'" : (int) $v); return $this; } public function primary(): static { $this->more .= ' PRIMARY KEY'; return $this; } public function index(): static { return $this; } }
    class Blueprint {
        private array $all = []; private array $extra = [];
        private function add(string $n, string $t): Column { return $this->all[] = new Column("$n $t"); }
        public function string(string $n, int $l = 255): Column { return $this->add($n, "VARCHAR($l)"); } public function text(string $n): Column { return $this->add($n, 'TEXT'); }
        public function unsignedBigInteger(string $n): Column { return $this->add($n, 'INTEGER'); } public function unsignedSmallInteger(string $n): Column { return $this->add($n, 'INTEGER'); } public function boolean(string $n): Column { return $this->add($n, 'INTEGER'); }
        public function primary(array $c): void { $this->extra[] = 'PRIMARY KEY ('.implode(', ', $c).')'; }
        public function lines(): array { return [...array_map(fn ($c) => $c->sql.$c->more, $this->all), ...$this->extra]; }
    }
}
namespace Illuminate\Database\Migrations { abstract class Migration {} }
namespace Illuminate\Console\Scheduling { class Event { public function everyMinute(): static { return $this; } public function withoutOverlapping(): static { return $this; } } class Schedule { public function command(string $c): Event { return new Event; } } }
namespace Illuminate\Console { abstract class Command { public const SUCCESS = 0; public array $said = []; public function line(string $t): void { $this->said[] = $t; } } }
namespace Illuminate\Support {
    abstract class ServiceProvider { public function __construct(protected \Fake\App $app) {} protected function loadRoutesFrom(string $p): void { require $p; } protected function callAfterResolving(string $c, \Closure $f): void { $f(new $c); } }
}
namespace Symfony\Component\HttpFoundation { class Response { public function __construct(public string $body = '', public int $status = 200, public array $headers = []) {} public function getStatusCode(): int { return $this->status; } } }
namespace Illuminate\Http {
    class Response extends \Symfony\Component\HttpFoundation\Response {} class JsonResponse extends Response {} class RedirectResponse extends Response {}
    class Request {
        public \Fake\Attributes $attributes; private array $query = [];
        public function __construct(public string $url, private string $content, private array $headers) { $this->attributes = new \Fake\Attributes; parse_str((string) parse_url($url, PHP_URL_QUERY), $this->query); }
        public function query(string $k, mixed $or = null): mixed { return $this->query[$k] ?? $or; } public function json(string $k): mixed { return json_decode($this->content, true)[$k] ?? null; } public function getContent(): string { return $this->content; }
        public function header(string $k): ?string { return $this->headers[strtolower($k)] ?? null; } public function isJson(): bool { return str_contains((string) $this->header('content-type'), 'json'); }
    }
}
namespace Illuminate\Foundation\Testing { trait RefreshDatabase {} }
namespace Tests {
    class Answer extends \Symfony\Component\HttpFoundation\Response {
        public function assertStatus(int $s): static { if ($s !== $this->status) throw new \Exception("HTTP $this->status instead of $s: $this->body"); return $this; }
        public function assertHeader(string $n, string $v): static { if (($this->headers[$n] ?? null) !== $v) throw new \Exception("$n is ".($this->headers[$n] ?? 'missing')); return $this; }
        public function json(): mixed { return json_decode($this->body, true); }
    }
    abstract class TestCase {
        protected \Fake\App $app; public int $checks = 0;
        protected function setUp(): void { \Illuminate\Support\Facades\DB::fresh(); (require glob(base_path('database/migrations/*.php'))[0])->up(); $this->app = \Fake\App::$one; $this->app->forget(); }
        public function call(string $method, string $url, array $server = [], string $content = ''): Answer {
            $headers = []; foreach ($server as $k => $v) $headers[strtolower(strtr(preg_replace('/^HTTP_/', '', $k), '_', '-'))] = $v;
            $request = new \Illuminate\Http\Request($url, $content, $headers); $path = parse_url($url, PHP_URL_PATH);
            foreach (\Fake\Route::$all as $route) {
                if (! in_array($method, $route->methods, true) || ! preg_match('#^'.preg_replace('#\{\w+\}#', '([^/]+)', $route->path).'$#', $path, $m)) continue;
                try {
                    $go = function ($request) use ($route, $m) { $c = $this->app->make($route->to[0]); return $c->{$route->to[1]}($request, ...array_slice($m, 1)); };
                    foreach ($route->middleware as $class) { $next = $go; $go = fn ($request) => (new $class)->handle($request, $next); }
                    $r = $go($request); return new Answer($r->body, $r->status, $r->headers);
                } catch (\Fake\Http $e) { return new Answer($e->getMessage(), $e->status); }
            }
            throw new \Exception("No route for $method $path");
        }
        protected function getJson(string $u): Answer { return $this->call('GET', $u); } protected function get(string $u): Answer { return $this->call('GET', $u); }
        protected function postJson(string $u, array $b): Answer { return $this->call('POST', $u, ['CONTENT_TYPE' => 'application/json'], json_encode($b)); }
        protected function assertSame(mixed $a, mixed $b, string $why = ''): void { if ($a !== $b) throw new \Exception("$why: ".json_encode($b).' instead of '.json_encode($a)); }
        protected function assertNull(mixed $a): void { $this->assertSame(null, $a); } protected function assertNotNull(mixed $a): void { if ($a === null) throw new \Exception('null'); } protected function assertCount(int $n, array $a): void { $this->assertSame($n, count($a)); }
        protected function assertStringContainsString(string $n, string $h): void { if (! str_contains($h, $n)) throw new \Exception("$n is not in $h"); }
        public function runAll(): int { $failed = 0; foreach (get_class_methods($this) as $t) { if (! str_starts_with($t, 'test_')) continue; try { $this->setUp(); $this->$t(); echo "ok $t\n"; } catch (\Throwable $e) { $failed++; echo "FAILED $t: {$e->getMessage()} at {$e->getFile()}:{$e->getLine()}\n"; } } return $failed; }
    }
}
namespace {
    Fake\App::$one = new Fake\App;
    foreach ([\Bridrail\Laravel\BridrailServiceProvider::class, \App\Checkout\CheckoutServiceProvider::class] as $class) { $provider = new $class(app()); $provider->register(); if (method_exists($provider, 'boot')) $provider->boot(); }
    $failed = (new \Tests\Feature\CheckoutTest)->runAll();
    (require glob(base_path('database/migrations/*.php'))[0])->down(); (require glob(base_path('database/migrations/*.php'))[0])->up();
    (new \App\Console\Commands\DemoOrder)->handle(new \App\Checkout\Orders);
    app()->make(\App\Console\Commands\RunJobs::class)->handle(app()->make(\App\Checkout\Checkout::class));
    exit($failed > 0 ? 1 : 0);
}
