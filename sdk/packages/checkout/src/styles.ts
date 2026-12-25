/** What every part needs: the variables, the amount with its sign, the drawings. Everything is driven by the `--fr-…` variables of `tokens()`; the fallbacks are the plain theme. */
export const coreCss = /* css */ `
:host{--mark-ink:var(--fr-mark);--g:var(--fr-ground,#fff);--s:var(--fr-surface,#f3f3f1);--i:var(--fr-ink,#17181a);--m:var(--fr-muted,#5e5f61);--l:var(--fr-line,#dadada);--a:var(--fr-accent,#17181a);--oa:var(--fr-on-accent,#fff);--ai:var(--fr-accent-ink,#17181a);--ar:var(--fr-accent-ring,#17181a);--r:var(--fr-radius,14px);--k:var(--fr-space,1);--t:calc(var(--fr-motion,1)*1ms);
display:block;color:var(--i);font-family:var(--fr-font,inherit);font-size:16px;line-height:1.5;-webkit-font-smoothing:antialiased;text-align:start}
:host([hidden]),[hidden]{display:none!important}
*{box-sizing:border-box;min-width:0}p,ol,ul{margin:0;padding:0;list-style:none}
:host{container:part/inline-size}
.price-in{white-space:nowrap;unicode-bidi:isolate}.sign{height:.72em;height:1cap;width:auto;vertical-align:baseline;overflow:visible}:host(fr-price){display:inline;font-size:inherit;color:inherit;line-height:inherit}
.glyph{flex:none;display:grid;place-items:center;width:34px;height:34px}.glyph ::slotted(*){max-width:34px;max-height:26px}
.line{width:28px;height:28px}.line path{fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
@keyframes draw{from{stroke-dasharray:1;stroke-dashoffset:1}to{stroke-dasharray:1;stroke-dashoffset:0}}
.name{flex:1;font-weight:550}.name small{display:block;font-size:14px;font-weight:400;color:var(--m);line-height:1.4}
.dot{flex:none;width:20px;height:20px;border-radius:50%;box-shadow:inset 0 0 0 1.5px var(--m);transition:box-shadow calc(180*var(--t))}.on .dot{box-shadow:inset 0 0 0 6.5px var(--ar)}
.headline{font-size:17px;font-weight:600}
.card-form{display:grid;gap:10px;min-width:0;container-type:inline-size}
/* Until the company's script has drawn its fields, their places are kept, so that nothing below them jumps. */
::slotted([data-fr-card]:empty){min-height:138px;border-radius:10px;background:linear-gradient(currentColor,currentColor) 0 18px/100% 44px no-repeat,linear-gradient(currentColor,currentColor) 0 100%/calc(50% - 4px) 44px no-repeat,linear-gradient(currentColor,currentColor) 100% 100%/calc(50% - 4px) 44px no-repeat;opacity:.09;animation:hold 900ms ease-in-out infinite alternate}@keyframes hold{to{opacity:.04}}
.marks{display:flex;flex-wrap:wrap;min-height:26px}
.plastic{--mark-ink:initial;--hue:var(--fr-card,var(--fr-accent,#41648c));--card:color-mix(in srgb,var(--hue) 13%,#f0f2f5);perspective:900px;width:min(100%,420px);height:clamp(124px,46cqi,168px);margin-inline:auto}.faces{position:relative;height:100%;transform-style:preserve-3d;transition:transform calc(520*var(--t)) cubic-bezier(.3,1.25,.4,1)}.flip .faces{transform:rotateY(180deg)}
.side{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:space-between;padding:14px 16px;border-radius:var(--round-card,14px);overflow:hidden;color:#1d2530;background:linear-gradient(205deg,#fff 30%,var(--card));box-shadow:inset 0 0 0 1px #0000001a,0 1px 2px #0000001f,0 14px 24px -14px #00000059;-webkit-backface-visibility:hidden;backface-visibility:hidden}.side::before{content:"";position:absolute;inset:0;background:linear-gradient(115deg,color-mix(in srgb,var(--hue) 11%,transparent) 36%,transparent 36.3%);transform:translateX(-100%);transition:transform calc(640*var(--t)) cubic-bezier(.2,.8,.2,1)}.known .side::before{transform:none}.side::after{content:"";position:absolute;inset:0;background:linear-gradient(105deg,transparent 32%,#ffffffd9 50%,transparent 68%);transform:translateX(-101%)}.sending .side::after{animation:sweep 1.15s cubic-bezier(.45,0,.25,1) infinite}@keyframes sweep{to{transform:translateX(101%)}}.side>*{position:relative}.back{transform:rotateY(180deg);justify-content:flex-start;gap:14px;padding-top:22px}
.upper,.lower{display:flex;align-items:center;justify-content:space-between;gap:10px}.gold{flex:none;width:32px;height:24px;border-radius:5px;background:linear-gradient(135deg,#ead9ab 0 34%,#c9ab68 34% 62%,#dcc58c 62%);box-shadow:inset 0 0 0 1px #0003,inset 11px 0 0 -10px #0005,inset -11px 0 0 -10px #0005}.upper .marks{justify-content:flex-end}.upper .net{margin:0}
.digits{display:flex;gap:clamp(8px,4cqi,16px)}.dots{display:flex;gap:4px;padding:5px 0}.dots i{width:6px;height:6px;border-radius:50%;background:currentColor;opacity:.3;transition:opacity calc(200*var(--t)),transform calc(260*var(--t)) cubic-bezier(.3,1.8,.5,1)}.done .dots i{opacity:1;transform:scale(1.25)}.dots:nth-child(2) i{transition-delay:calc(50*var(--t))}.dots:nth-child(3) i{transition-delay:calc(100*var(--t))}.dots:nth-child(4) i{transition-delay:calc(150*var(--t))}
.digits,.until,.code{border-radius:8px;box-shadow:0 0 0 1.5px transparent;transition:box-shadow calc(180*var(--t))}.digits{padding:2px 8px;margin:0 -8px}.until{padding:3px 8px;margin-inline-start:-8px;font-size:13px;line-height:1.3;color:#565f6b}.until.done{color:inherit}.spot{box-shadow:0 0 0 1.5px #1d253073}.bad:is(.digits,.until,.code){box-shadow:0 0 0 1.5px #b3261e}
.plastic .line{width:20px;height:20px;opacity:.6;transition:opacity calc(240*var(--t)),transform calc(320*var(--t)) cubic-bezier(.3,1.8,.5,1)}.ready .line{opacity:1;transform:scale(1.15)}.stripe{height:30px;margin:0 -16px;background:#232a33}.code{align-self:flex-end;padding:4px 12px;background:#0000000d}
.net{display:flex;align-items:center;max-width:160px;margin-inline-end:6px;overflow:clip;transition:max-width calc(240*var(--t)) ease-out,margin calc(240*var(--t)),opacity calc(140*var(--t)),visibility calc(240*var(--t))}.net.off{max-width:0;margin:0;opacity:0;visibility:hidden}
.net i{font-style:normal;font-size:13px;line-height:1;white-space:nowrap;padding:6px 7px;border-radius:6px;box-shadow:inset 0 0 0 1px color-mix(in srgb,currentColor 45%,transparent);transition:box-shadow calc(140*var(--t))}.on i{box-shadow:inset 0 0 0 2px currentColor;font-weight:600}.net ::slotted(*){height:24px;max-width:64px}
.logo{display:block;flex:none;width:auto;height:calc(var(--mark,20px)*var(--high,1))}.upper .marks{align-items:center;gap:0 9px}.upper .net.off{margin-inline-end:-9px}.nets{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px;--mark:17px}.name .nets{display:flex;margin-top:5px}
.hint{min-height:20px;margin:0;font-size:13.5px;line-height:20px;text-wrap:pretty}.hint.bad{color:var(--bad,var(--fr-bad,#b3261e))}
@media(prefers-reduced-motion:reduce){*,*::before{animation:none!important;transition:none!important}}
/* A phone on its side: the fields matter more than the picture. */
@media(max-height:480px){.plastic{height:104px}.side{padding-block:10px}.back{padding-top:14px;gap:8px}.stripe{height:22px}}
@media(forced-colors:active){.side{border:1px solid CanvasText}}
`;

/** The checkout of a page: ticket, lines, methods, button, status. */
export const css = /* css */ `
.checkout,.checkout>div{display:grid;gap:calc(20px*var(--k))}.checkout{background:var(--g);padding:0}.here:empty{display:none}.idle{position:absolute}.checkout .card-form .plastic{margin-inline:0}
@container part (min-width:720px){.checkout{grid-template-columns:minmax(0,5fr) minmax(0,7fr);gap:clamp(28px,5cqi,64px);align-items:start}.about{position:sticky;top:24px}}
@container part (min-width:960px){.checkout .card-form:has(.plastic){grid-template-columns:minmax(0,300px) minmax(0,1fr);column-gap:20px}.checkout .plastic{grid-row:1/3}.checkout .plastic~.hint{grid-column:2}}

.ticket{--n:var(--fr-notch,9px);position:relative;display:grid;border-radius:var(--r);color:var(--oa);isolation:isolate}
.face{padding:calc(18px*var(--k)) calc(22px*var(--k));background:var(--a);border-radius:inherit;transition:padding calc(320*var(--t)) cubic-bezier(.2,.8,.2,1),border-radius calc(320*var(--t));
-webkit-mask:radial-gradient(circle var(--n) at 0 50%,#0000 98%,#000) 0 0/51% 100% no-repeat,radial-gradient(circle var(--n) at 100% 50%,#0000 98%,#000) 100% 0/51% 100% no-repeat;mask:radial-gradient(circle var(--n) at 0 50%,#0000 98%,#000) 0 0/51% 100% no-repeat,radial-gradient(circle var(--n) at 100% 50%,#0000 98%,#000) 100% 0/51% 100% no-repeat}
.label{font-size:14px;opacity:.86}
.total{display:flex;flex-wrap:wrap;align-items:baseline;font-size:clamp(34px,11cqi,52px);line-height:1.08;font-weight:650;letter-spacing:-.02em;font-variant-numeric:tabular-nums;unicode-bidi:isolate}
.total{gap:0 .22em}.total .unit{font-size:.42em;letter-spacing:0;font-weight:550}.total .minor{font-size:.62em}
.ticket.torn .face{padding-block:calc(12px*var(--k));border-end-start-radius:4px;border-end-end-radius:4px}
.stubs{display:grid;grid-template-columns:repeat(var(--parts,1),minmax(0,1fr));gap:4px}
.stubs:not(:empty){margin-top:4px}
.stubs li{background:color-mix(in srgb,var(--a) 13%,var(--g));color:var(--i);padding:calc(9px*var(--k)) 11px;border-radius:4px;animation:tear calc(420*var(--t)) cubic-bezier(.2,.9,.25,1.15) backwards;animation-delay:calc(var(--at)*45*var(--t))}
.stubs li:first-child{background:color-mix(in srgb,var(--a) 26%,var(--g));border-end-start-radius:var(--r)}.stubs li:last-child{border-end-end-radius:var(--r)}
.stubs li>span{display:block}.when{font-size:13px;color:var(--i)}.share{font-weight:600;font-size:15px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere}
@keyframes tear{from{transform:translateY(-70%) rotate(-1.5deg);opacity:0}}
@container (max-width:400px){.stubs{grid-template-columns:repeat(min(2,var(--parts)),minmax(0,1fr))}.stubs li{border-radius:4px}.stubs li:nth-last-child(2):nth-child(odd){border-end-start-radius:var(--r)}}
.punch{position:absolute;inset-inline-end:calc(22px*var(--k));top:50%;width:54px;height:54px;margin-top:-27px;padding:12px;border-radius:50%;background:var(--g);opacity:0;transform:scale(1.7)}
.punch path{fill:none;stroke:var(--fr-good,#1a7a4c);stroke-width:2.6;stroke-linecap:round;stroke-linejoin:round;stroke-dasharray:1;stroke-dashoffset:1}
.ticket[data-phase=paid] .punch{opacity:1;transform:none;transition:transform calc(240*var(--t)) cubic-bezier(.3,1.6,.5,1),opacity calc(90*var(--t))}
.ticket[data-phase=paid] .punch path{stroke-dashoffset:0;transition:stroke-dashoffset calc(320*var(--t)) calc(190*var(--t)) ease-out}
.ticket[data-phase=paid] .face{animation:press calc(260*var(--t)) ease-out}
@keyframes press{40%{transform:scale(.985)}}
.ticket[data-phase=refunded] .face{background:var(--s);color:var(--i)}
.blank .face,.blank{background:var(--s);min-height:104px}

.lines li{display:flex;justify-content:space-between;gap:16px;padding:calc(7px*var(--k)) 0}.lines .price{white-space:nowrap;font-variant-numeric:tabular-nums}.count,.extra{color:var(--m)}

fieldset{border:0;margin:0;padding:0}legend{padding:0;font-size:17px;font-weight:600;margin-bottom:calc(10px*var(--k))}
.options{position:relative;display:grid;gap:2px}
.mark{position:absolute;border-radius:var(--r);background:var(--s);box-shadow:inset 0 0 0 2px var(--ar);transition:transform calc(260*var(--t)) cubic-bezier(.2,.9,.3,1.08),width calc(200*var(--t)),height calc(200*var(--t));pointer-events:none}
label{position:relative;display:flex;align-items:center;gap:14px;min-height:calc(60px*var(--k));padding:calc(9px*var(--k)) 16px;border-radius:var(--r);cursor:pointer;-webkit-tap-highlight-color:transparent}
label input{position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:inherit}
label:has(input:disabled){cursor:default}label:has(input:focus-visible){outline:3px solid var(--ar);outline-offset:2px}
label.on .line path{animation:draw calc(420*var(--t)) ease-out}
@media(hover:hover){.rows label:not(.on):hover,.tiles label:not(.on):hover{background:color-mix(in srgb,var(--s) 60%,transparent)}}

.tiles .options{grid-template-columns:repeat(auto-fit,minmax(min(148px,100%),1fr));gap:8px}
.tiles label{flex-direction:column;align-items:flex-start;gap:6px;padding:14px;box-shadow:inset 0 0 0 1px var(--l)}.tiles .dot{display:none}.tiles label.on{box-shadow:none}

.wallet .options{display:flex;flex-direction:column;gap:0;padding-top:4px}
.wallet label{align-items:flex-start;min-height:92px;padding:15px 18px;color:var(--i);background:color-mix(in srgb,var(--a) calc(8% + var(--at)*6%),var(--g));box-shadow:0 -1px 0 var(--g),0 0 0 1px color-mix(in srgb,var(--i) 9%,transparent);transition:margin calc(320*var(--t)) cubic-bezier(.2,.9,.3,1.05),transform calc(320*var(--t)) cubic-bezier(.2,.9,.3,1.05),background calc(200*var(--t))}
.wallet label+label{margin-top:-36px}
.wallet label.on{background:var(--a);color:var(--oa)}.wallet label.on+label{margin-top:8px}.wallet label.on small{color:inherit}.wallet label.on .dot{box-shadow:inset 0 0 0 6.5px var(--oa)}
.wallet .name small{opacity:0;transition:opacity calc(200*var(--t))}.wallet label.on small,.wallet label:last-child small{opacity:1}
.wallet .glyph{height:26px}

.waiting{display:grid;gap:8px}.waiting i{height:calc(58px*var(--k));border-radius:var(--r);background:var(--s);animation:wait 1.4s ease-in-out infinite alternate}.waiting i:nth-child(2){animation-delay:.2s}.waiting i:nth-child(3){animation-delay:.4s}@keyframes wait{to{opacity:.45}}

.pay{position:relative;overflow:hidden;display:block;width:100%;min-height:calc(56px*var(--k));padding:12px 20px;border:0;border-radius:var(--r);background:var(--a);color:var(--oa);font:inherit;font-size:17px;font-weight:600;cursor:pointer;touch-action:manipulation;transition:transform calc(140*var(--t)),background calc(240*var(--t)),color calc(240*var(--t))}
.pay:hover{background:color-mix(in srgb,var(--a) 90%,var(--oa))}.pay:active{transform:scale(.985)}.pay:focus-visible{outline:3px solid var(--ar);outline-offset:3px}
.pay[aria-disabled]{cursor:default}.pay.busy{background:var(--s);color:var(--i);transform:none}
.pay.busy::before{content:"";position:absolute;inset:0;background:color-mix(in srgb,var(--a) 22%,transparent);transform-origin:left;animation:fill 7s cubic-bezier(.1,.7,.1,1) forwards}:host([dir=rtl]) .pay.busy::before{transform-origin:right}
.say{position:relative}@keyframes fill{from{transform:scaleX(.04)}to{transform:scaleX(.94)}}
.fine,.test{margin-top:10px;font-size:14px;color:var(--m)}.fine:empty{display:none}.test{color:var(--i);font-weight:550}

.status{border-radius:var(--r)}.status.none{display:none}.status{background:var(--s);padding:calc(14px*var(--k)) 18px;animation:say calc(260*var(--t)) ease-out}@keyframes say{from{opacity:0;transform:translateY(-6px)}}
.good .headline{color:var(--fr-good,#1a7a4c)}.bad .headline{color:var(--fr-bad,#b3261e)}
@media(prefers-reduced-motion:reduce){.pay.busy::before{transform:scaleX(.5)}}
@media(forced-colors:active){.mark,label.on{outline:2px solid Highlight}.pay{border:1px solid ButtonText}}
`;

/** Only for `<fr-island>`, so that a page without one does not carry it. */
export const islandCss = /* css */ `
:host(fr-island){pointer-events:none;--mark-ink:#fff}.stage{--w:var(--fr-accent-well,color-mix(in srgb,var(--a) 87%,var(--oa)));position:relative;overflow-x:clip;color:var(--oa);transition:transform calc(160*var(--t))}.stage:focus{outline:0}.stage:has(.go:active){transform:scale(.975)}
.skin{position:absolute;inset:0;width:100%;height:100%;overflow:visible}.skin path{fill:var(--a)}
.clip{position:absolute;left:0;top:0;overflow:hidden;border-radius:28px}.view{position:absolute;top:0;left:50%;translate:-50%;width:max-content;max-width:var(--max);pointer-events:auto}.wide{width:var(--max);padding:8px}
.stage button{border:0;background:none;color:inherit;font:inherit;text-align:start;cursor:pointer;touch-action:manipulation;-webkit-tap-highlight-color:transparent}.stage button:focus-visible{outline:2.5px solid var(--oa);outline-offset:-5px}
.pill{display:flex;align-items:center;gap:12px;min-height:56px;padding:8px 20px;white-space:nowrap}.go{padding-inline-end:10px;width:100%;border-radius:28px}.say{font-weight:600}.sum{display:inline-block;font-weight:600;font-variant-numeric:tabular-nums;white-space:nowrap}.pill .name{flex:0 1 auto;white-space:normal;line-height:1.25}.pill .name+.sum{margin-inline-start:8px}
.price-in{display:inline-block}.chip{display:grid;place-items:center;width:36px;height:36px;border-radius:50%;background:var(--w)}
.arrow{width:22px;height:22px}.arrow path,.ring path,.tick path{fill:none;stroke:currentColor;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}:host([dir=rtl]) .arrow{scale:-1 1}
.head{display:flex;justify-content:space-between;align-items:center;gap:12px;min-height:44px;padding:0 14px 4px}
.stage ul{display:grid;gap:6px}.row{display:flex;align-items:center;gap:12px;width:100%;min-height:56px;padding:8px 16px;border-radius:20px;background:var(--w)!important;transition:transform calc(150*var(--t))}.row:active{transform:scale(.97)}.row[aria-disabled]{cursor:default}
.row .glyph,.pill .glyph{width:26px;height:26px}.row .line,.pill .line{width:26px;height:26px}.stage .name{line-height:1.3}.stage .name small{color:inherit;font-size:13.5px}.name>span{display:inline-block}.more{font-weight:550;white-space:nowrap}
.stage .dot{width:18px;height:18px;box-shadow:inset 0 0 0 1.5px currentColor}.stage .on .dot{box-shadow:inset 0 0 0 6px currentColor}.waits .dot{animation:turn .8s linear infinite;box-shadow:none;border:2px solid;border-inline-end-color:transparent}
@media(hover:hover){.row:not([aria-disabled]):hover{box-shadow:inset 0 0 0 1.5px color-mix(in srgb,var(--oa) 45%,transparent)}}
.hint.bad{color:inherit;font-weight:600}.card-form{padding:6px 10px 0}.stage .send{justify-content:center;margin-top:6px;background:var(--oa)!important;color:var(--a);font-weight:600;border-radius:28px}.send.waits{position:relative;overflow:hidden}.send.waits::after{content:"";position:absolute;inset:0;background:linear-gradient(105deg,transparent 25%,currentColor 50%,transparent 75%);opacity:.22;transform:translateX(-101%);animation:sweep 1.15s cubic-bezier(.45,0,.25,1) infinite}
.stage .fine,.wrong{margin:0;padding:10px 14px 8px;color:inherit;font-size:13.5px;line-height:1.45}.wrong{padding:0 14px 12px;font-size:15px}.wrong b{font-weight:600}
.drop{position:absolute;left:0;top:0;width:44px;height:44px;padding:0;display:grid;place-items:center;border-radius:50%;pointer-events:auto}.drop[inert]{pointer-events:none}.stage .drop:focus-visible{outline-offset:-4px}.drop .arrow{margin-inline-end:3px}
.ring{padding:11px;pointer-events:none}.ring.on path{transform-origin:12px 12px;animation:turn .9s linear infinite}@keyframes turn{to{rotate:1turn}}
.end{display:flex;align-items:center;gap:14px;min-height:56px;padding:12px 22px}.end.paid{padding:8px;padding-inline-start:22px}.words{font-size:14.5px;line-height:1.4}.stage .headline{color:inherit;font-size:16px;line-height:1.35}.words .row{margin-top:12px;justify-content:center;font-weight:600}
.seal{flex:none;display:grid;place-items:center;width:40px;height:40px;border-radius:50%;background:var(--oa);color:var(--a);animation:seal calc(420*var(--t)) calc(220*var(--t)) cubic-bezier(.3,1.6,.5,1) backwards}@keyframes seal{from{transform:scale(0)}}
.tick{width:24px;height:24px}.tick path{stroke-width:2.6;animation:draw calc(300*var(--t)) calc(440*var(--t)) ease-out backwards}
.told{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
@media(forced-colors:active){.skin path{fill:Canvas;stroke:CanvasText}}
`;
