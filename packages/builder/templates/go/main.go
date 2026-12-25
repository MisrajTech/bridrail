// The shop's server. It keeps the orders, and talks to the Bridrail gateway about payments.
package main

import (
	"context"
	"flag"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	bridrail "rails.brdgpay.com/go"

	"__MODULE__/internal/shop"
)

func main() {
	demo := flag.Bool("demo-order", false, "make one order to try the checkout with, print its address, and stop")
	flag.Parse()
	if err := run(*demo); err != nil {
		log.Fatal(err)
	}
}

func run(demo bool) error {
	orders, err := shop.OpenOrders(env("DATABASE_PATH", "shop.db"))
	if err != nil {
		return err
	}
	defer orders.Close()
	gateway, err := bridrail.New("", "") // BRIDRAIL_URL and BRIDRAIL_KEY
	if err != nil {
		return err
	}
	checkout := shop.NewCheckout(orders, gateway, env("PUBLIC_URL", "__PUBLIC_URL__"), os.Getenv("PAYMENT_ENVIRONMENT") != "production")

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	if demo {
		id, err := orders.Create(ctx, __AMOUNT__, "__CURRENCY__", demoDetails)
		fmt.Printf("%s/orders/%s\n", env("PUBLIC_URL", "__PUBLIC_URL__"), id)
		return err
	}

	// Ships paid orders and settles open ones, every minute.
	go func() {
		for {
			select {
			case <-ctx.Done():
				return
			case <-time.After(time.Minute):
				checkout.RunJobs(ctx, shop.Ship)
			}
		}
	}()

	server := &http.Server{
		Addr:              env("ADDRESS", "127.0.0.1:__PORT__"),
		Handler:           shop.Handler(checkout, os.Getenv("WEBHOOK_FORWARD_SECRET"), shop.IsStaff),
		ReadHeaderTimeout: 10 * time.Second,
	}
	go func() {
		<-ctx.Done()
		wait, cancel := context.WithTimeout(context.Background(), 20*time.Second)
		defer cancel()
		_ = server.Shutdown(wait)
	}()
	log.Printf("Listening on http://%s", server.Addr)
	if err := server.ListenAndServe(); err != http.ErrServerClosed {
		return err
	}
	return nil
}

func env(name, otherwise string) string {
	if value := os.Getenv(name); value != "" {
		return value
	}
	return otherwise
}

// Made up. Your shop sends the customer's own.
var demoDetails = shop.Details{
	Customer: &bridrail.Customer{FirstName: "Test", LastName: "Customer", Email: "test@example.com", Phone: "__PHONE__", RegisteredAt: "2025-01-01"},
	Billing:  &bridrail.Address{Line1: "Test Street 1", City: "Test City", PostalCode: "12211", Country: "__COUNTRY__"},
	Items:    []bridrail.Item{{Name: "Test item", Quantity: 1, UnitAmount: __AMOUNT__, Category: "Other"}},
}
