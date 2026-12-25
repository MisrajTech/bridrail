// The block checkout asks the server for everything that matters. This only puts the name and the description on the page.
(({ registerPaymentMethod }, { getSetting }, { createElement }, { decodeEntities }) => {
  const settings = getSetting('bridrail_data', {});
  const title = decodeEntities(settings.title || 'Bridrail');
  const Description = () => createElement('div', null, decodeEntities(settings.description || ''));
  registerPaymentMethod({
    name: 'bridrail',
    label: createElement('span', null, title),
    ariaLabel: title,
    content: createElement(Description),
    edit: createElement(Description),
    canMakePayment: () => true,
    supports: { features: settings.supports || ['products'] },
  });
})(window.wc.wcBlocksRegistry, window.wc.wcSettings, window.wp.element, window.wp.htmlEntities);
