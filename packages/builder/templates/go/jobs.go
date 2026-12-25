package shop

import (
	"context"
	//@if later
	"errors"
	"fmt"
	//@end
	"log"
	//@if later

	bridrail "rails.brdgpay.com/go"
	//@end
)

// Ship is yours to replace. It has to be safe to repeat: give the order number to the warehouse and to the e-mail service
// as their key.
func Ship(_ context.Context, id string) error {
	log.Printf("Ship %s", id)
	return nil
}

// RunJobs does what has to happen even if nobody opens a page.
func (c *Checkout) RunJobs(ctx context.Context, ship func(context.Context, string) error) {
	c.settleOpenOrders(ctx)
	c.shipPaidOrders(ctx, ship)
}

// shipPaidOrders: if the warehouse is down, the order stays on the list, and the next run tries again.
func (c *Checkout) shipPaidOrders(ctx context.Context, ship func(context.Context, string) error) {
	paid, err := c.orders.toShip(ctx)
	if err != nil {
		log.Printf("Nothing was shipped: %v", err)
	}
	for _, order := range paid {
		//@if later
		if err := c.takeReserved(ctx, order); err != nil {
			log.Printf("Not shipped yet: %s: %v", order.ID, err)
			continue
		}
		//@end
		if err := ship(ctx, order.ID); err != nil {
			log.Printf("Not shipped yet: %s: %v", order.ID, err)
			continue
		}
		if err := c.orders.markShipped(ctx, order.ID); err != nil {
			log.Printf("Shipped, but not written down: %s: %v", order.ID, err)
		}
	}
}

// settleOpenOrders is for the customer who never came back while no webhook arrived. It asks the provider how the payment
// ended.
func (c *Checkout) settleOpenOrders(ctx context.Context) {
	open, err := c.orders.toSettle(ctx)
	if err != nil {
		log.Printf("Nothing was settled: %v", err)
	}
	for _, order := range open {
		if _, err := c.look(ctx, order, false); err != nil {
			log.Printf("Not settled yet: %s: %v", order.ID, err)
		}
	}
}
//@if later

// takeReserved takes the reserved money when the parcel leaves. It looks first, so a repeat takes nothing twice.
func (c *Checkout) takeReserved(ctx context.Context, order *Order) error {
	if order.PaidWith == "" {
		return errors.New("this order has no payment")
	}
	payment, err := c.gateway.GetPayment(ctx, bridrail.GetPaymentInput{PaymentID: order.PaidWith})
	if err != nil {
		return err
	}
	if payment.Status == "authorized" {
		payment, err = c.gateway.CapturePayment(ctx, bridrail.CapturePaymentInput{PaymentID: order.PaidWith, IdempotencyKey: order.ID + "/capture"})
		if err != nil {
			return err
		}
	}
	if payment.Status != "succeeded" {
		return fmt.Errorf("the money was not taken: the payment is %s", payment.Status)
	}
	return nil
}
//@end
