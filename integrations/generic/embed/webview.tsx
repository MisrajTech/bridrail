// The checkout page of your shop inside an app made with Expo or React Native: npx expo install react-native-webview expo-web-browser
// Type-checked by its shape only; it has not run on a phone yet.
import { useRef } from 'react';
import * as WebBrowser from 'expo-web-browser';
import { WebView } from 'react-native-webview';

const SHOP = 'https://shop.example';

/** `back` is a link that opens this app, such as myshop://paid. Your shop's result page leads there. */
export function PayInApp({ order, back, onReturn }: { order: string; back: string; onReturn: () => void }) {
  const view = useRef<WebView>(null);
  return (
    <WebView
      ref={view}
      source={{ uri: `${SHOP}/pay?order=${encodeURIComponent(order)}` }}
      originWhitelist={['https://*']}
      // Only your own shop stays in the web view. The provider's page opens in the system browser, where Apple Pay, saved
      // cards and the bank's app work, and where the customer can see whose page it is.
      onShouldStartLoadWithRequest={({ url }) => {
        if (url.startsWith(`${SHOP}/`)) return true;
        // Closing the browser proves nothing. The shop asks its provider when the page is loaded again.
        void WebBrowser.openAuthSessionAsync(url, back).finally(() => { view.current?.reload(); onReturn(); });
        return false;
      }}
    />
  );
}
