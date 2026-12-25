package bridrail

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"regexp"
	"strconv"
	"time"
)

// SignatureHeader carries the signature of a forwarded webhook.
const SignatureHeader = "X-Bridrail-Signature"

// ErrWebhook means the webhook is not genuine. Answer 401 and ignore its content.
var ErrWebhook = errors.New("bridrail: the webhook is not genuine")

var signaturePattern = regexp.MustCompile(`^t=(\d{1,12}),v1=([0-9a-f]{64})$`)

// Event is what the gateway forwards. Handle each ID once: providers deliver again.
type Event struct {
	ID       string   `json:"id"`
	Type     string   `json:"type"`
	Provider string   `json:"provider"`
	Payment  *Payment `json:"payment,omitempty"`
	Refund   *Refund  `json:"refund,omitempty"`
}

// VerifyWebhook returns the event, or ErrWebhook. Pass the body exactly as it arrived.
func VerifyWebhook(body []byte, signature, secret string, now time.Time) (*Event, error) {
	if len(secret) < 16 {
		return nil, errors.New("bridrail: the webhook secret must have at least 16 characters")
	}
	match := signaturePattern.FindStringSubmatch(signature)
	if match == nil {
		return nil, ErrWebhook
	}
	mac := hmac.New(sha256.New, []byte(secret))
	mac.Write([]byte(match[1] + "."))
	mac.Write(body)
	claimed, _ := hex.DecodeString(match[2])
	if !hmac.Equal(mac.Sum(nil), claimed) {
		return nil, ErrWebhook
	}
	seconds, _ := strconv.ParseInt(match[1], 10, 64)
	if age := now.Sub(time.Unix(seconds, 0)); age > 5*time.Minute || age < -5*time.Minute {
		return nil, ErrWebhook
	}
	var event Event
	if err := json.Unmarshal(body, &event); err != nil {
		return nil, ErrWebhook
	}
	return &event, nil
}

// WebhookHandler verifies forwarded webhooks and calls handle for genuine ones. It works with net/http and
// every router built on it. When handle fails the answer is 500, and the provider delivers again.
func WebhookHandler(secret string, handle func(*http.Request, *Event) error) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, err := io.ReadAll(http.MaxBytesReader(w, r.Body, 1<<20))
		if err != nil {
			http.Error(w, "unreadable body", http.StatusBadRequest)
			return
		}
		event, err := VerifyWebhook(body, r.Header.Get(SignatureHeader), secret, time.Now())
		if err != nil {
			http.Error(w, "not genuine", http.StatusUnauthorized)
			return
		}
		if err := handle(r, event); err != nil {
			http.Error(w, "not handled", http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	})
}
