// A starting point for React Native and Expo: the same engine and the same server route, drawn with native views.
// Copy it into your app and make it yours. Needs `npx expo install expo-web-browser`.
//
// It has been type-checked, and the engine in it is tested without a browser, but it has not run on a phone yet.
import { useState, useSyncExternalStore, useEffect } from 'react';
import { ActivityIndicator, AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import * as WebBrowser from 'expo-web-browser';
import { createCheckout, missing, speak, type Platform } from 'bridrail-fintech-checkout/headless';

/** What a browser would do. `back` is where your shop's `resultUrl` leads: a link that opens this app. */
const phone = (back: string): Platform => {
  let tell = () => {};
  return {
  leave(next) {
    // A form that must be posted needs a page of your own shop that posts it.
    if (next.type !== 'redirect') throw new Error('This provider wants a form: open a page of your shop that posts it');
    void WebBrowser.openAuthSessionAsync(next.url, back).then(() => tell(), () => tell());
  },
  // The payment page lies over the app. When it closes, or the app is active again, the shop is asked whether it was
  // paid; the closing itself proves nothing.
  onReturn(seen) {
    tell = seen;
    let away = false;
    const watch = AppState.addEventListener('change', (state) => { if (state !== 'active') away = true; else if (away) seen(); });
    return () => { tell = () => {}; watch.remove(); };
  },
  can: (method) => method !== 'apple_pay',
  };
};

export function NativeCheckout({ order, endpoint, back, locale = 'en' }: { order: string; endpoint: `https://${string}`; back: string; locale?: string }) {
  const [client] = useState(() => createCheckout({ order, endpoint, locale, platform: phone(back) }));
  const state = useSyncExternalStore(client.subscribe, () => client.state);
  useEffect(() => { void client.load(); }, [client]);
  const { say, name, money, dir } = speak(locale);
  const { phase, session, methods, selected } = state;
  const align = { textAlign: dir === 'rtl' ? 'right' : 'left' } as const;
  if (phase === 'paid') return <Text style={[styles.title, align]} accessibilityRole="alert">{say('paid')}</Text>;
  if (phase === 'processing' || phase === 'unresolved') return <Text style={align} accessibilityRole="alert">{say(phase)} {say(`${phase}More`, { order })}</Text>;
  if (!session) return phase === 'unavailable' ? <Pressable style={styles.pay} onPress={() => void client.load()}><Text style={styles.on}>{say('again')}</Text></Pressable> : <ActivityIndicator />;
  const busy = ['starting', 'leaving', 'checking', 'updating'].includes(phase);
  const [first] = missing(state);
  return (
    <View style={styles.all}>
      <Text style={[styles.title, align]}>{money(session.order.amount, session.order.currency)}</Text>
      {session.delivery?.options.map((option) => <Choice key={option.id} on={option.id === session.delivery?.chosen} words={option.name} press={() => void client.deliver(option.id)} />)}
      {session.addresses?.options.map((option) => <Choice key={option.id} on={option.id === session.addresses?.chosen} words={option.name} press={() => void client.ship(option.id)} />)}
      {methods.map(({ id }) => <Choice key={id} on={id === selected} words={name(id)} press={() => client.select(id)} />)}
      {state.problem === 'declined' && <Text style={align} accessibilityRole="alert">{say('declined')}</Text>}
      <Pressable accessibilityRole="button" disabled={busy || first !== undefined} style={[styles.pay, first !== undefined && styles.off]} onPress={() => void client.pay()}>
        <Text style={styles.on}>{busy ? say(phase === 'checking' ? 'confirming' : 'opening') : say('pay', { amount: money(session.order.amount, session.order.currency) })}</Text>
      </Pressable>
    </View>
  );
}
const Choice = ({ on, words, press }: { on: boolean; words: string; press: () => void }) => <Pressable accessibilityRole="radio" accessibilityState={{ checked: on }} onPress={press} style={[styles.tile, on && styles.chosen]}><Text>{words}</Text></Pressable>;
const styles = StyleSheet.create({
  all: { gap: 8 }, title: { fontSize: 28, fontWeight: '700' }, tile: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 20, backgroundColor: '#f2f2f7' }, chosen: { borderWidth: 2, borderColor: '#1c1c1e' },
  pay: { minHeight: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 26, backgroundColor: '#1c1c1e' }, off: { opacity: 0.5 }, on: { color: '#fff', fontWeight: '600' },
});
