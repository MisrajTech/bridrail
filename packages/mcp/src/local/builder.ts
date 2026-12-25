// The one place where the server meets the builder. Both are bundled together when the package is made.
export * from '../../../builder/src/index.ts';
export const ACTIONS = ['pay', 'order', 'book', 'donate', 'top_up', 'reserve'] as const;
