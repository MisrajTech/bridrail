<div dir="rtl">

# Bridrail MCP

**أنت تتكلم، وهو يبني صفحة الدفع ويكتب الكود في مشروعك.**

تستخدم Codex أو Cursor أو غيرهما من مساعدات البرمجة. تقول للمساعد، بالعربية أو الإنجليزية، كيف تريد صفحة الدفع وبماذا يدفع عملاؤك، فيعرض عليك الصفحة. إذا أعجبتك كتب ملفاتها في مشروعك، باللغة والإطار اللذين تعمل بهما، وشغّل اختباراتها. ولا تكتب أنت سطر كود.

> **أنت:** ابنِ لي صفحة دفع بالعربية. عملائي يدفعون بمدى وApple Pay.
> **المساعد:** تفضّل: العربية أولًا، وفيها مدى وApple Pay والبطاقات. [صورة الصفحة]
> **أنت:** اجعلها خضراء وزواياها أكثر استدارة.
> **المساعد:** صارت خضراء، وكل نص فيها ما زال مقروءًا. [صورة الصفحة]
> **أنت:** ممتاز. متجري مبني على Laravel. اكتب الكود.
> **المساعد:** الملفات في مشروعك والاختبارات ناجحة. بقي مفتاحان تدخلهما أنت.

كلمة MCP اسم للوصلة بين المساعد والأداة، وهذه هي الأداة. وتركيبها يعني أن تخبر مساعدك مرة واحدة بأنها موجودة.

[English](README.md)

## التركيب في دقيقتين

تحتاج إلى Node.js 22.13 أو أحدث.

**1. ركّبها.** من npm:

<div dir="ltr">

```sh
npm install --global bridrail-fintech-mcp
bridrail-mcp --version
```

</div>

**2. أخبر مساعدك.** ابحث عن اسمه في القائمة أدناه، وأنت في مجلد مشروعك.

**3. قل له:** «ابنِ لي صفحة دفع».

### أي برنامج يدعم MCP

تقرأ أغلب المساعدات هذه الصيغة من ملف إعداداتها، ويذكر توثيق مساعدك اسم الملف:

<div dir="ltr">

```json
{ "mcpServers": { "bridrail": { "command": "bridrail-mcp" } } }
```

</div>

إذا كان المساعد يعمل من مجلد غير مجلد مشروعك فأضف `"args": ["--root", "/full/path/of/your/project"]`. وللمساعدات التالية صيغة أو ملف خاص بها.

### Codex

في `.codex/config.toml` داخل مشروعك، ويقرؤه Codex بعد أن تمنح المشروع ثقتك:

<div dir="ltr">

```toml
[mcp_servers.bridrail]
command = "bridrail-mcp"
cwd = "/full/path/of/your/project"
```

</div>

### Cursor

في `.cursor/mcp.json` داخل مشروعك:

<div dir="ltr">

```json
{
  "mcpServers": {
    "bridrail": { "type": "stdio", "command": "bridrail-mcp", "args": ["--root", "${workspaceFolder}"] }
  }
}
```

</div>

### Windsurf

اختر *Open MCP config file* في Cascade، وأضف هذا مع المسار الكامل لمشروعك، ثم اضغط زر التحديث:

<div dir="ltr">

```json
{
  "mcpServers": {
    "bridrail": { "command": "bridrail-mcp", "args": ["--root", "/full/path/of/your/project"] }
  }
}
```

</div>

### VS Code

في `.vscode/mcp.json` داخل مشروعك، وتشغّله من الأمر *MCP: List Servers*:

<div dir="ltr">

```json
{
  "servers": {
    "bridrail": { "type": "stdio", "command": "bridrail-mcp", "args": ["--root", "${workspaceFolder}"] }
  }
}
```

</div>

إعدادات Copilot الأحدث تقرأ `~/.copilot/mcp-config.json` بدلًا منه. هناك اسم القائمة `mcpServers`، ويحتاج `--root` إلى المسار الكامل.

### Gemini CLI

<div dir="ltr">

```sh
gemini mcp add bridrail bridrail-mcp
```

</div>

يُحفظ الإعداد لهذا المشروع، ويعرض `/mcp` هل اتصل.

### Zed

في إعداداتك (*zed: open settings file*). النقطة الخضراء في *Settings → AI → MCP Servers* تعني أنه يعمل:

<div dir="ltr">

```json
{
  "context_servers": {
    "bridrail": { "command": "bridrail-mcp", "args": ["--root", "/full/path/of/your/project"], "env": {} }
  }
}
```

</div>

إذا لم يجد التطبيق الأمر `bridrail-mcp` فاكتب مساره الكامل: يعرضه `which bridrail-mcp`، وعلى Windows الأمر `where bridrail-mcp`. وفي JSON على Windows اكتب `\\` مكان كل `\`.

هذه الخطوات بحسب توثيق كل جهة كما كان في 24 ديسمبر 2026: [Codex](https://developers.openai.com/codex/mcp)، [Cursor](https://cursor.com/docs/mcp)، [Windsurf](https://docs.devin.ai/windsurf/plugins/cascade/mcp)، [VS Code](https://code.visualstudio.com/docs/agents/reference/mcp-configuration)، [Gemini CLI](https://geminicli.com/docs/tools/mcp-server)، [Zed](https://zed.dev/docs/ai/mcp). والصيغة العامة من [توثيق MCP](https://modelcontextprotocol.io/docs/develop/connect-local-servers). جرّبنا الأداة مع برنامج MCP الرسمي للاختبار، لا داخل كل تطبيق من هذه.

## خمس محادثات

**من الصفر إلى صفحة**

> **أنت:** أريد صفحة دفع. أبيع في الكويت، بالعربية والإنجليزية.
> **المساعد:** مع أي مزوّد دفع لديك حساب؟ في الكويت Tap وMyFatoorah وغيرهما.
> **أنت:** Tap.
> **المساعد:** هكذا ستبدو، والمبالغ بالدينار بثلاث منازل عشرية. أأغيّر شيئًا أم أكتب الكود؟

**بشكل موقعك**

> **أنت:** خلّها تشبه بقية موقعنا.
> **المساعد:** أخذت الأخضر والخلفية واستدارة الزوايا من ملف globals.css. كانت كتابة الزر صعبة القراءة فوق هذا الأخضر، فصارت بيضاء.

**ترتيب من عندك**

> **أنت:** ضع الطلب في جهة والدفع في الجهة الأخرى، وفوقهما صورة متجرنا.
> **المساعد:** هكذا؟ على الجوال يظهر الطلب أولًا.
> **أنت:** نعم. واكتب «اقتربت» بدل «طلبك».

**طريقة دفع ثانية**

> **أنت:** أضف الدفع على 4 دفعات مع تابي.
> **المساعد:** صارت تابي خيارًا ثانيًا، وتعرض الصفحة الدفعات الأربع بمبالغها. تحتاج إلى حساب لدى تابي، واسم المفتاح الذي ستدخله مكتوب في ملف .env.example.

**طلباتك**

> **أنت:** اعرض لي طلبات اليوم في جدول، وطلبات الأسبوع في رسم بياني.
> **المساعد:** الصفحتان جاهزتان، وتبقيان مغلقتين حتى نكتب من يحق له فتحهما. كيف يسجّل زملاؤك دخولهم؟

## ماذا يتذكّر

كل ما اخترته محفوظ في ملف واحد داخل مشروعك اسمه `bridrail.design.json`. أغلق النافذة، أو عد بعد أسبوع، أو انتقل إلى مساعد آخر، فيكمل من حيث توقفت. في الملف اختياراتك فقط، بلا مفتاح ولا بيانات عميل ولا طلبات، فاحفظه في Git مع مشروعك. والاستوديو المرئي في الموقع يستخدم الملف نفسه.

وإذا عدّلت ملفًا بيدك بقي كما عدّلته: يعرف المساعد أنه تغيّر، ولا يستبدله إلا بإذنك. وفي `.bridrail/backup` نسخة من كل ما استُبدل.

## ماذا يستطيع أن يكتب

| الصفحة | Next.js وReact وVue وNuxt وSvelte وAngular وHTML بلا إطار |
| --- | --- |
| الخادم | Next.js وExpress وFastify وNestJS وHono وNode.js وLaravel وDjango وFastAPI وGo وRails وSpring |

تعمل أي صفحة مع أي خادم. مع Laravel وDjango وFastAPI وGo وRails وSpring تعمل بوابة الدفع من Bridrail بجوار تطبيقك، ولا يتوفر هناك بعد طلب العنوان ولا إدخال البطاقة داخل الصفحة.

ومع الصفحة اختبارات تعمل بلا إنترنت، وملف `.env.example` فيه أسماء المفاتيح، وشرح قصير بلغتك.

## ما لا يفعله

- **لا يأخذ مفتاحًا أبدًا.** لا تلصق مفتاحًا في المحادثة. تدخل المفاتيح بنفسك في ملف `.env`، وكل طلب فيه مفتاح مرفوض.
- **لا يحرّك مالًا** ولا يتصل بأي مزوّد دفع.
- **يكتب داخل مشروعك فقط،** لا خارجه، ولا يكتب في `.env`.
- **يشغّل ثلاثة أشياء فقط:** `npm install` وفحص الأنواع والاختبارات، وحين يطلبها المساعد.

الربط مع المزوّدين تجريبي: اختُبر على ردود مُعدّة مسبقًا. قبل أن تبيع جرّب بحسابك التجريبي عملية دفع واستردادًا وإشعار webhook. ويخبرك المساعد بما بقي.

## لمن يريد التفاصيل: أدواته

| الأداة | عملها |
| --- | --- |
| `start_design` و`get_design` و`update_design` و`list_options` | يبدأ التصميم ويقرؤه ويغيّره، ويعرض الخيارات |
| `set_theme` و`edit_layout` و`set_words` و`add_data_view` | الألوان والترتيب والكلمات وصفحات الطلبات |
| `preview_design` | ملف HTML واحد في `.bridrail/`، مع صورة إن كان على جهازك Chrome أو Chromium |
| `detect_project` | يعرف الإطار واللغة ومدير الحزم في مشروعك |
| `generate_code` و`write_code` و`run_checks` | يعرض الملفات ثم يكتبها ثم يثبت أنها تعمل |
| `search_docs` و`get_doc` و`list_providers` و`get_provider` و`validate_config` و`simulate_payment` و`explain_error` و`get_changelog` | يجيب عن أسئلة الحزمة من توثيق موجود داخلها |

وفيه بدايات جاهزة: `build_checkout` و`restyle_checkout` و`add_provider` و`orders_dashboard`، وتجدها في كثير من المساعدات إذا كتبت `/`.

الرخصة Apache-2.0. لا علاقة رسمية بين Bridrail والمزوّدين والمنتجات المذكورة هنا.

</div>
