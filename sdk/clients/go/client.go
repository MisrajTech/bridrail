// Package bridrail is the client for the Bridrail gateway: one contract for payment providers in
// the GCC and Middle East.
//
// Nothing is retried. Sending the same request again is safe: the gateway returns the first result.
package bridrail

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"strings"
	"time"
)

// maxAnswer is more than any answer of the gateway.
const maxAnswer = 8 << 20

// Client talks to a gateway. It is safe for concurrent use.
type Client struct {
	url  string
	key  string
	http *http.Client
}

// Option changes a Client.
type Option func(*Client)

// WithHTTPClient uses your client, for its timeouts, proxy or tracing. Redirects are never followed.
func WithHTTPClient(client *http.Client) Option {
	return func(c *Client) {
		own := *client
		c.http = &own
	}
}

// New makes a client. Empty values come from BRIDRAIL_URL and BRIDRAIL_KEY.
func New(url, key string, options ...Option) (*Client, error) {
	if url == "" {
		url = os.Getenv("BRIDRAIL_URL")
	}
	if url == "" {
		url = "http://127.0.0.1:8080"
	}
	if key == "" {
		key = os.Getenv("BRIDRAIL_KEY")
	}
	if key == "" {
		return nil, errors.New("bridrail: pass a key, or set BRIDRAIL_KEY")
	}
	c := &Client{url: strings.TrimRight(url, "/"), key: key, http: &http.Client{Timeout: 60 * time.Second}}
	for _, option := range options {
		option(c)
	}
	// Following a redirect would send the key to another address.
	c.http.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	return c, nil
}

// String hides the key.
func (c *Client) String() string { return "bridrail.Client(" + c.url + ")" }

// GoString hides the key from %#v.
func (c *Client) GoString() string { return c.String() }

// Error says what went wrong and what to do now. Use errors.As to get it.
type Error struct {
	Status  int    `json:"-"`
	Code    string `json:"code"`
	Message string `json:"message"`
	// Outcome is "unknown" when the money may have moved. Do not pay again; look first.
	Outcome         string   `json:"outcome"`
	Retryable       bool     `json:"retryable"`
	NextStep        string   `json:"nextStep"`
	Provider        string   `json:"provider"`
	ProviderCode    string   `json:"providerCode"`
	Missing         []string `json:"missing"`
	ApprovalRequest string   `json:"approvalRequest"`
	cause           error
}

func (e *Error) Error() string { return "bridrail: " + e.Code + ": " + e.Message }

// Unwrap returns the network error, if there was one.
func (e *Error) Unwrap() error { return e.cause }

// Bool is for optional fields that are true when left out, such as Capture.
func Bool(value bool) *bool { return &value }

func (c *Client) call(ctx context.Context, method, path string, input, output any) error {
	encoded, err := json.Marshal(input)
	if err != nil {
		return fmt.Errorf("bridrail: %w", err)
	}
	fields := map[string]json.RawMessage{}
	if err := json.Unmarshal(encoded, &fields); err != nil {
		return fmt.Errorf("bridrail: %w", err)
	}
	text := func(raw json.RawMessage) string {
		var value string
		if json.Unmarshal(raw, &value) == nil {
			return value
		}
		return string(raw)
	}
	for name, raw := range fields {
		if place := "{" + name + "}"; strings.Contains(path, place) {
			if text(raw) == "" {
				return fmt.Errorf("bridrail: %s is required", name)
			}
			path = strings.Replace(path, place, url.PathEscape(text(raw)), 1)
			delete(fields, name)
		}
	}
	var body io.Reader
	if method == http.MethodGet {
		query := url.Values{}
		for name, raw := range fields {
			query.Set(name, text(raw))
		}
		if len(query) > 0 {
			path += "?" + query.Encode()
		}
	} else {
		encoded, _ = json.Marshal(fields)
		body = bytes.NewReader(encoded)
	}
	request, err := http.NewRequestWithContext(ctx, method, c.url+path, body)
	if err != nil {
		return fmt.Errorf("bridrail: %w", err)
	}
	request.Header.Set("Authorization", "Bearer "+c.key)
	request.Header.Set("Accept", "application/json")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("User-Agent", "bridrail-go/"+Version)
	answer, err := c.http.Do(request)
	if err != nil {
		return unreachable(method, err)
	}
	defer answer.Body.Close()
	content, err := io.ReadAll(io.LimitReader(answer.Body, maxAnswer))
	if err != nil {
		return unreachable(method, err)
	}
	if answer.StatusCode < 200 || answer.StatusCode > 299 {
		var problem struct {
			Error *Error `json:"error"`
		}
		if json.Unmarshal(content, &problem) != nil || problem.Error == nil {
			problem.Error = &Error{Code: "invalid_answer", Message: fmt.Sprintf("the gateway answered %d", answer.StatusCode), Outcome: "unknown"}
		}
		problem.Error.Status = answer.StatusCode
		return problem.Error
	}
	if err := json.Unmarshal(content, output); err != nil {
		return &Error{Status: answer.StatusCode, Code: "invalid_answer", Message: "the gateway's answer could not be read", Outcome: "unknown", cause: err}
	}
	return nil
}

func unreachable(method string, cause error) *Error {
	outcome := "unknown"
	if method == http.MethodGet {
		outcome = "not_processed"
	}
	return &Error{Code: "gateway_unreachable", Message: cause.Error(), Outcome: outcome, NextStep: "Send the same request again. If the first one arrived, the gateway returns its result.", cause: cause}
}
