import { ChangeDetectionStrategy, Component } from '@angular/core';
import { CheckoutPage } from './checkout-page.ts';
//@if views
import { StaffPage } from './staff-page.ts';
//@end
import { langOf } from './words.ts';

/** `/orders/<number>`__STAFF_PATH__. With Angular’s router, put the pages in its routes instead. */
@Component({
  selector: 'app-root',
  changeDetection: ChangeDetectionStrategy.OnPush,
  //@if views
  imports: [CheckoutPage, StaffPage],
  //@else
  imports: [CheckoutPage],
  //@end
  template: `
    @if (area === 'orders') {
      <app-checkout-page [order]="id" [locale]="locale" />
    }
    <!--@if views-->
    @if (area === 'staff') {
      <app-staff-page [view]="id" [locale]="locale" />
    }
    <!--@end-->
  `,
})
export class App {
  protected readonly locale = langOf(location.search);
  protected readonly area = location.pathname.split('/')[1];
  protected readonly id = location.pathname.split('/')[2] ?? '';
}
