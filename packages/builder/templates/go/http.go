package shop

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"net/url"
	//@if pages
	"os"
	"path/filepath"
	//@end
	"strings"
	"time"
	_ "time/tzdata" // The shop's time zone, wherever this runs.

	bridrail "rails.brdgpay.com/go"
)

// IsStaff says who may see every order and send money back. Nobody, until you write it: look at the session cookie or the
// token of the request, and return true only for your own staff.
func IsStaff(_ *http.Request) bool { return false }

type server struct {
	*Checkout
	isStaff func(*http.Request) bool
}

// Handler has every route of the checkout, of the staff, and of the website. secret is the one that the gateway signs its
// webhooks with.
func Handler(c *Checkout, secret string, isStaff func(*http.Request) bool) http.Handler {
	s := &server{c, isStaff}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /api/checkout/session", s.getSession)
	mux.HandleFunc("GET /api/checkout/status", s.getStatus)
	mux.HandleFunc("POST /api/checkout/pay", s.postPay)
	// Some providers send the customer back with a POST.
	mux.HandleFunc("GET /api/checkout/return", s.comeBack)
	mux.HandleFunc("POST /api/checkout/return", s.comeBack)
	// The signature is checked on the raw body, before anything reads it. An error makes the provider deliver again.
	mux.Handle("POST /api/checkout/webhook", bridrail.WebhookHandler(secret, func(r *http.Request, event *bridrail.Event) error {
		err := c.receive(r.Context(), event)
		if err != nil {
			log.Printf("The webhook was not handled: %v", err)
		}
		return err
	}))
	mux.HandleFunc("GET /api/staff/orders", s.getOrders)
	mux.HandleFunc("POST /api/staff/orders/{id}/refunds", s.postRefund)
	//@if pages
	website(mux)
	//@end
	return mux
}

func write(w http.ResponseWriter, status int, body any) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(status)
	if err := json.NewEncoder(w).Encode(body); err != nil {
		log.Print(err)
	}
}

// fail tells the customer that it did not work. The reason is for the log.
func fail(w http.ResponseWriter, err error) {
	log.Print(err)
	write(w, http.StatusServiceUnavailable, answer{"error": "unavailable"})
}

// order finds the order that is asked for, or answers itself. If your order numbers can be guessed, check here that the
// order belongs to the customer who asks.
func (s *server) order(w http.ResponseWriter, r *http.Request, id string) *Order {
	order, err := s.orders.Find(r.Context(), id)
	if err != nil {
		fail(w, err)
		return nil
	}
	if order == nil {
		write(w, http.StatusNotFound, answer{"error": "not_found"})
	}
	return order
}

// read reads JSON that one of our own pages has sent. A page of someone else's cannot send JSON here, and a browser says
// where a request comes from.
func (s *server) read(w http.ResponseWriter, r *http.Request, into any) bool {
	own, _ := url.Parse(s.base)
	origin := r.Header.Get("Origin")
	if !strings.HasPrefix(r.Header.Get("Content-Type"), "application/json") || (origin != "" && origin != own.Scheme+"://"+own.Host) {
		write(w, http.StatusForbidden, answer{"error": "forbidden"})
		return false
	}
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 20_000)).Decode(into); err != nil {
		write(w, http.StatusBadRequest, answer{"error": "invalid_json"})
		return false
	}
	return true
}

func (s *server) getSession(w http.ResponseWriter, r *http.Request) {
	order := s.order(w, r, r.URL.Query().Get("order"))
	if order == nil {
		return
	}
	session, err := s.session(r.Context(), order)
	if err != nil {
		fail(w, err)
		return
	}
	write(w, http.StatusOK, session)
}

func (s *server) getStatus(w http.ResponseWriter, r *http.Request) {
	order := s.order(w, r, r.URL.Query().Get("order"))
	if order == nil {
		return
	}
	order, err := s.look(r.Context(), order, false)
	if err != nil {
		fail(w, err)
		return
	}
	status := answer{"status": order.Status}
	if order.Status == "failed" && order.Declined != "" {
		status["declined"] = order.Declined
	}
	write(w, http.StatusOK, status)
}

func (s *server) postPay(w http.ResponseWriter, r *http.Request) {
	var input struct {
		Order, Method, Locale string
		Amount                *int64
	}
	if !s.read(w, r, &input) {
		return
	}
	order := s.order(w, r, input.Order)
	if order == nil {
		return
	}
	status, body, err := s.pay(r.Context(), order, input.Method, input.Locale, input.Amount)
	if err != nil {
		fail(w, err)
		return
	}
	write(w, status, body)
}

// comeBack: coming back proves nothing, so the provider is asked.
func (s *server) comeBack(w http.ResponseWriter, r *http.Request) {
	order := s.order(w, r, r.URL.Query().Get("order"))
	if order == nil {
		return
	}
	err := s.orders.markBack(r.Context(), order.ID)
	if err == nil {
		_, err = s.look(r.Context(), order, false)
	}
	if err != nil {
		log.Print(err) // The page asks again by itself.
	}
	w.Header().Set("Cache-Control", "no-store")
	http.Redirect(w, r, s.base+"/orders/"+url.PathEscape(order.ID), http.StatusSeeOther)
}

func (s *server) getOrders(w http.ResponseWriter, r *http.Request) {
	if !s.isStaff(r) {
		write(w, http.StatusForbidden, answer{"error": "forbidden"})
		return
	}
	filter := r.URL.Query().Get("filter")
	switch filter {
	case "":
		filter = "all"
	case "all", "open", "processing", "paid", "failed", "unresolved", "refunded":
	default:
		write(w, http.StatusBadRequest, answer{"error": "unknown_filter"})
		return
	}
	found, err := s.orders.latest(r.Context(), filter, since(r.URL.Query().Get("period")))
	if err != nil {
		fail(w, err)
		return
	}
	// Only what the pages show. Names, addresses and phone numbers stay here.
	rows := []answer{}
	for _, order := range found {
		row := answer{
			"reference": order.ID, "status": order.Status, "amount": order.Amount, "currency": order.Currency, "method": order.Method,
			"provider": order.Provider, "createdAt": order.CreatedAt.UTC(), "refunded": order.Refunded, "attempts": order.Attempt,
		}
		if order.PaymentID == "" && order.PaidWith == "" {
			row["attempts"] = order.Attempt - 1
		}
		if order.PaidWith != "" {
			row["paidAt"] = order.PaidAt.UTC()
		}
		rows = append(rows, row)
	}
	write(w, http.StatusOK, answer{"orders": rows})
}

// since is midnight, as many days ago, where the shop is.
func since(period string) time.Time {
	days, known := map[string]int{"today": 0, "week": 6, "month": 29}[period]
	zone, err := time.LoadLocation("__TIME_ZONE__")
	if !known || err != nil {
		return time.UnixMilli(0)
	}
	now := time.Now().In(zone)
	return time.Date(now.Year(), now.Month(), now.Day()-days, 0, 0, 0, 0, zone)
}

func (s *server) postRefund(w http.ResponseWriter, r *http.Request) {
	if !s.isStaff(r) {
		write(w, http.StatusForbidden, answer{"error": "forbidden"})
		return
	}
	var input struct {
		Number int
		Amount int64
	}
	if !s.read(w, r, &input) {
		return
	}
	if input.Number < 1 || input.Amount < 0 {
		write(w, http.StatusBadRequest, answer{"error": "number_required"})
		return
	}
	refund, err := s.Refund(r.Context(), r.PathValue("id"), input.Number, input.Amount)
	var problem *bridrail.Error
	switch {
	case err == nil:
		write(w, http.StatusOK, answer{"refund": refund})
	case errors.Is(err, ErrRefund):
		write(w, http.StatusConflict, answer{"error": err.Error()})
	case errors.As(err, &problem):
		write(w, http.StatusBadGateway, answer{"error": problem.Code})
	default:
		fail(w, err)
	}
}
//@if pages

// website serves the files of the website. Every order and every staff page is the same HTML file, whose script reads the
// address.
func website(mux *http.ServeMux) {
	directory := os.Getenv("PUBLIC_DIR")
	if directory == "" {
		directory = "__PUBLIC_DIR__"
	}
	page := func(w http.ResponseWriter, r *http.Request) {
		http.ServeFile(w, r, filepath.Join(directory, "index.html"))
	}
	mux.HandleFunc("GET /orders/{id}", page)
	mux.HandleFunc("GET /staff/{page}", page)
	mux.Handle("GET /", http.FileServer(http.Dir(directory)))
}
//@end
