// Package sqlite stands in for modernc.org/sqlite where Go's module proxy cannot be reached: the same driver name, on top
// of the SQLite in Python's standard library. Only for test/prove.ts.
package sqlite

import (
	"bufio"
	"database/sql"
	"database/sql/driver"
	"encoding/json"
	"errors"
	"io"
	"os/exec"
	"strings"
	"sync"
)

const script = `
import json, sqlite3, sys
db = sqlite3.connect(sys.argv[1], timeout=5, isolation_level=None)
for line in sys.stdin:
    ask = json.loads(line)
    try:
        if ";" in ask["q"].rstrip().rstrip(";"):
            db.executescript(ask["q"]); out = {"c": [], "r": [], "n": 0}
        else:
            args = {str(i + 1): a for i, a in enumerate(ask["a"])}
            cur = db.execute(ask["q"], args)
            out = {"c": [d[0] for d in cur.description or []], "r": cur.fetchall(), "n": cur.rowcount}
    except Exception as e:
        out = {"e": str(e)}
    print(json.dumps(out), flush=True)
`

func init() { sql.Register("sqlite", drv{}) }

type drv struct{}

func (drv) Open(name string) (driver.Conn, error) {
	path, _, _ := strings.Cut(name, "?")
	command := exec.Command("python3", "-I", "-c", script, path)
	in, _ := command.StdinPipe()
	out, _ := command.StdoutPipe()
	if err := command.Start(); err != nil {
		return nil, err
	}
	return &conn{in: in, out: bufio.NewReader(out), command: command}, nil
}

type conn struct {
	sync.Mutex
	in      io.WriteCloser
	out     *bufio.Reader
	command *exec.Cmd
}
type result struct {
	C []string
	R [][]any
	N int64
	E string
	i int
}

func (c *conn) ask(query string, args []driver.Value) (*result, error) {
	c.Lock()
	defer c.Unlock()
	if args == nil {
		args = []driver.Value{}
	}
	line, _ := json.Marshal(map[string]any{"q": query, "a": args})
	if _, err := c.in.Write(append(line, '\n')); err != nil {
		return nil, err
	}
	text, err := c.out.ReadBytes('\n')
	if err != nil {
		return nil, err
	}
	decoder := json.NewDecoder(strings.NewReader(string(text)))
	decoder.UseNumber()
	var r result
	if err := decoder.Decode(&r); err != nil {
		return nil, err
	}
	if r.E != "" {
		return nil, errors.New(r.E)
	}
	return &r, nil
}
func (c *conn) Prepare(query string) (driver.Stmt, error) { return &stmt{c, query}, nil }
func (c *conn) Close() error                              { c.in.Close(); return c.command.Wait() }
func (c *conn) Begin() (driver.Tx, error)                 { _, err := c.ask("BEGIN IMMEDIATE", nil); return tx{c}, err }

type tx struct{ *conn }

func (t tx) Commit() error   { _, err := t.ask("COMMIT", nil); return err }
func (t tx) Rollback() error { _, err := t.ask("ROLLBACK", nil); return err }

type stmt struct {
	*conn
	query string
}

func (s *stmt) Close() error                                    { return nil }
func (s *stmt) NumInput() int                                   { return -1 }
func (s *stmt) Exec(args []driver.Value) (driver.Result, error) { r, err := s.ask(s.query, args); return r, err }
func (s *stmt) Query(args []driver.Value) (driver.Rows, error)  { r, err := s.ask(s.query, args); return r, err }

func (r *result) LastInsertId() (int64, error) { return 0, nil }
func (r *result) RowsAffected() (int64, error) { return r.N, nil }
func (r *result) Columns() []string            { return r.C }
func (r *result) Close() error                 { return nil }
func (r *result) Next(into []driver.Value) error {
	if r.i >= len(r.R) {
		return io.EOF
	}
	for at, value := range r.R[r.i] {
		if number, ok := value.(json.Number); ok {
			whole, err := number.Int64()
			if err != nil {
				return err
			}
			value = whole
		}
		into[at] = value
	}
	r.i++
	return nil
}
