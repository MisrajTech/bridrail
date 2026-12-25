import 'bridrail-fintech-checkout';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  CUSTOM_ELEMENTS_SCHEMA,
  input,
  signal,
  type OnInit,
} from '@angular/core';
//@if table || cards || timeline
import { NgTemplateOutlet } from '@angular/common';
//@end
//@if chart
import { barsOf, CHART } from './orders-data.ts';
//@end
import { isMoney, labelOf, loadOrders, textOf, type Loaded } from './orders-data.ts';
//@if signs
import './signs.ts';
//@end
import { dirOf, pages, words, type Lang } from './words.ts';

/** The pages for the people who run the shop: `/staff/<page>`. The server refuses everybody until `isStaff` is written. */
@Component({
  selector: 'app-staff-page',
  changeDetection: ChangeDetectionStrategy.OnPush,
  //@if table || cards || timeline
  imports: [NgTemplateOutlet],
  //@end
  schemas: [CUSTOM_ELEMENTS_SCHEMA],
  templateUrl: './staff-page.html',
})
export class StaffPage implements OnInit {
  readonly view = input.required<string>();
  readonly locale = input.required<Lang>();
  protected readonly loaded = signal<Loaded>({ state: 'loading' });
  protected readonly page = computed(() => pages.find(({ id }) => id === this.view()));
  protected readonly orders = computed(() => {
    const loaded = this.loaded();
    return loaded.state === 'ready' ? loaded.orders : [];
  });
  protected readonly notice = computed(() => {
    const { state } = this.loaded();
    const text = words[this.locale()];
    return state !== 'ready' ? text[state] : this.orders().length === 0 ? text.empty : '';
  });
  //@if chart
  protected readonly chart = computed(() => barsOf(this.orders(), this.locale(), '__CURRENCY__'));
  protected readonly size = CHART;
  //@end
  protected readonly linkTo = (id: string) => `/staff/${id}?lang=${this.locale()}`;
  protected readonly dirOf = dirOf;
  protected readonly pages = pages;
  protected readonly words = words;
  protected readonly isMoney = isMoney;
  protected readonly labelOf = labelOf;
  protected readonly textOf = textOf;

  async ngOnInit(): Promise<void> {
    const page = this.page();
    if (page) this.loaded.set(await loadOrders(page));
  }
}
