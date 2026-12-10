# מבנה נתונים (ERD)

כל הנתונים של סלי נשמרים בטלפון, בשלושה אזורים: 10 ישויות אישיות (כולל השיחה עם הבוט), 4 ישויות של הסוכן, ו-9 ישויות של מטמון נתוני שוק. באנדרואיד הן ב-SQLite, ובאייפון באחסון של אפליקציית הרשת (IndexedDB), עם אותן שדות. סיסמאות אף פעם לא נשמרות במסד הנתונים.

## תרשים

&#91;embedded content: ERD · 10 ישויות אישיות, 4 של הסוכן, 9 של מטמון השוק\]

ההצעה (Quote) מולידה אפשרויות, ואפשרות שנבחרה הופכת להזמנה אחת או לשתיים בפיצול. כל הזמנה מתמלאת בריצות סוכן, וכל ריצה שומרת את הצעדים שלה ביומן. במטמון השוק הרשת (Chain) היא המרכז, והמחיר (Price) יושב בין סניף למוצר.

## נתונים אישיים

SQLite בטלפון. PK = מפתח ראשי, FK = מפתח זר באותו אזור, ← שוק = הפניה לפי מזהה למטמון נתוני השוק.

| ישות | שדות | מפתחות וקשרים | הערות |
| --- | --- | --- | --- |
| Settings | address {street, number, city, settlementHint}, allowPickup, pickupPoints {chainId: pointId}, clubs {chainId: bool}, agentPermissions {cookies, login, slot, ai}, slotPrefs {day, from, to}, thresholds | רשומה אחת. 1:N ל-Coverage | settlementHint ממולא רק בכתובת לא סטנדרטית, כמו בסיס |
| Coverage | id, chainId, mode, status, method, level, servingStoreId, pointId, checkedAt | PK id. ייחודי לפי (chainId, mode). chainId, servingStoreId, pointId ← שוק | servingStoreId רק כשהאתר מציג סניף. נבדק שוב כל 30 יום ובכל שינוי כתובת |
| BasketItem | id, name, mode, barcode, groupId, regularQty, weekQty, unit, note, sortOrder | PK id. groupId → AlternativeGroup. barcode ← שוק (Product.itemCode) | mode=exact מחייב barcode. mode=any מחייב groupId |
| AlternativeGroup | id, name, approvedAt | PK id. 1:N ל-GroupMember ול-BasketItem | קבוצת מוצרים שאישרת כחלופות |
| GroupMember | groupId, chainId, itemCode | PK (groupId, chainId, itemCode). groupId → AlternativeGroup. chainId, itemCode ← שוק | מוצר אחד בקבוצה, ברשת אחת |
| Quote | id, createdAt, forDate, basketHash, pricesAsOf | PK id. 1:N ל-QuoteOption | נשמרת ההצעה האחרונה, כדי להציג אותה בלי רשת |
| QuoteOption | id, quoteId, rank, parts \[{chainId, basketItemIds}\], itemsTotal, fees, total, coveragePct | PK id. quoteId → Quote. 1:N ל-Order | חלק אחד = חנות אחת. שני חלקים = פיצול |
| Order | id, quoteOptionId, chainId, storeId, mode, pointId, deliverySlot, quoteTotal, cartTotal, savedVsNext, status | PK id. quoteOptionId → QuoteOption. 1:N ל-OrderLine ול-AgentRun. chainId, storeId, pointId ← שוק | פיצול יוצר שתי הזמנות מאותה אפשרות |
| OrderLine | id, orderId, basketItemId, nameSnapshot, itemCode, qty, quotedPrice, cartPrice, status | PK id. orderId → Order. basketItemId → BasketItem | nameSnapshot שומר את ההיסטוריה גם אם הפריט נמחק מהסל |

## הסוכן והבוט

הסוכן שומר מה שהוא צריך כדי לפעול בשמך, ומתעד כל פעולה. הסיסמה עצמה לא נמצאת כאן: רק סימון שהיא קיימת במחזיק המפתחות.

| ישות | שדות | מפתחות וקשרים | הערות |
| --- | --- | --- | --- |
| SiteAccount | chainId, hasCredential, loginState, lastLoginAt, consent, consentAt | PK chainId ← שוק | באנדרואיד הסיסמה ב-SecureStore תחת המפתח sali.cred.\<chainId>, מוגנת ב-Face ID או טביעת אצבע. באייפון אין סיסמה בסלי, ו-loginState מדווח מקיצור הדרך |
| AgentRun | id, kind, chainId, orderId, startedAt, endedAt, status, usedAI, aiCalls | PK id. orderId → Order. 1:N ל-AgentStep | ריצה שהושהתה ממשיכה מאותו צעד |
| AgentStep | runId, seq, action, targetSummary, source, result, at | PK (runId, seq). runId → AgentRun | targetSummary עובר דרך מסננת הפרטיות לפני שנשמר |
| AdapterPatch | id, chainId, step, locator, successCount, status, createdAt | PK id. chainId ← שוק | תיקון שה-AI מצא. נכנס לשימוש קבוע אחרי שתי הצלחות |
| ChatMessage | id, role, text, action, actionState, createdAt | PK id. action מפנה לפעולה בסל או ל-AgentRun | השיחה עם הבוט. נשמרת 30 יום בטלפון בלבד. actionState: done, undone, pending, declined |

## מטמון נתוני שוק

נתוני שוק ציבוריים, באותו SQLite בטלפון, רק לחנויות שמגיעות לכתובת: רשתות, סניפים, מוצרים, מחירים, מבצעים ונקודות איסוף. המזהים כאן הם אלה שהנתונים האישיים והסוכן מפנים אליהם.

המקור הוא קובץ המחירים היומי בענן. הטלפון טוען ממנו רק את החנויות שמגיעות אליו, ולא שולח בחזרה דבר.

| ישות | שדות | מפתחות וקשרים | הערות |
| --- | --- | --- | --- |
| Chain | chainId, name, kind, coverageMethod, showsServingStore, siteUrl, hasCartAdapter | PK chainId. 1:N ל-Store, PickupPoint, Product. 1:1 ל-AdapterHealth | ברשת: המזהה מקובצי השקיפות. בחנות איסוף: מזהה פנימי |
| Store | storeId, chainId, name, city, isOnline | PK storeId. chainId → Chain. 1:N ל-Price ול-Promo. 1:1 ל-DeliveryRule | isOnline מסמן את החנות המקוונת שמשרתת משלוחים |
| PickupPoint | pointId, chainId, name, address, city, lat, lng, schedule, orderCutoff, restricted, notes, seenAt | PK pointId. chainId → Chain | restricted = לדיירי בניין או לעובדי חברה בלבד, ולא מוצגת (COV-10) |
| Product | chainId, itemCode, name, manufacturer, quantity, unit, isWeighted | PK (chainId, itemCode). chainId → Chain | itemCode הוא הברקוד ברוב המוצרים |
| Price | storeId, itemCode, price, unitPrice, source, updatedAt | PK (storeId, itemCode). storeId → Store. itemCode → Product | source מבדיל בין קובץ שקיפות למחיר שנקרא מהאתר |
| Promo | chainId, promoId, storeId, type, minQty, minBasket, price, percent, clubOnly, start, end | PK (chainId, promoId). storeId → Store. 1:N ל-PromoItem | מבצע מסוג לא מוכר לא נטען לחישוב |
| PromoItem | chainId, promoId, itemCode | PK (chainId, promoId, itemCode). → Promo, → Product |  |
| DeliveryRule | storeId, fee, minOrder, freeAbove, verifiedAt | PK storeId. storeId → Store | נבדק מול האתר, עם תאריך בדיקה |
| AdapterHealth | chainId, lastOk, lastError, blockedBy, checkedAt | PK chainId. chainId → Chain | blockedBy אומר למה המתאם עצר, למשל אישור עוגיות (COV-11) |

## ערכים מותרים

| שדה | ערכים |
| --- | --- |
| Chain.kind | chain (רשת), pickup (חנות איסוף) |
| Chain.coverageMethod | full\_address (רחוב ומספר), street (רחוב בלי מספר), settlement\_list (רשימת יישובים), area\_map (מפת אזורים), manual (בדיקה ידנית) |
| Coverage.mode | home, pickup |
| Coverage.status | yes, no, unknown |
| Coverage.level | street, settlement, area |
| BasketItem.mode | exact (מוצר מסוים), any (כל מותג) |
| BasketItem.unit | unit (יחידה), kg (ק"ג) |
| Price.source | file (קובץ שקיפות), live (מהאתר) |
| Order.mode | home, pickup |
| Order.status | filling, ready, ordered, cancelled, failed |
| OrderLine.status | added, substituted, missing, manual |
| SiteAccount.loginState | unknown, ok, expired, failed |
| SiteAccount.consent | none, rejected\_optional, accepted\_all |
| AgentRun.kind | coverage, prices, slot, fill, read\_cart |
| AgentRun.status | running, paused, waiting\_user, done, failed, handed\_over |
| AgentStep.source | script, ai |
| AdapterPatch.status | suggested, active, retired |
| AdapterHealth.blockedBy | none, login, otp, captcha, consent |

Order.status=ordered מסומן בידי המשתמש אחרי התשלום באתר, כי האפליקציה לא משלמת ולא יודעת שהתשלום בוצע.

## כללים

- **מה יוצא ל-AI ומה לא.** כתובת, שם, טלפון, הזמנות וסיסמאות לא נשלחים לספק ה-AI. הבוט שולח רק את הבקשה, תוכן הסל והמחירים, דרך שרת ביניים שלא שומר אותם. הכתובת יוצאת רק לאתרי החנויות עצמן, לבדיקת משלוח ולהזמנה.
- **סיסמאות מחוץ למסד הנתונים.** SiteAccount שומרת רק hasCredential. הסיסמה במחזיק המפתחות באנדרואיד ואצל אפל באייפון, ולא נכנסת ליומן, לגיבוי או ל-AI.
- **הפניה לפי מזהה, לא העתקה.** chainId, storeId, itemCode ו-pointId מחברים בין הנתונים האישיים למטמון השוק. מזהה שנעלם (מוצר ירד, נקודה נסגרה) מסמן את הפריט "לא נמצא", ולא מוחק אותו.
- **היסטוריה לא נשברת.** מחיקת פריט מהסל לא מוחקת שורות הזמנה. OrderLine שומרת שם ומחיר כפי שהיו בזמן ההזמנה.
- **כל מחיר עם תאריך.** Price.updatedAt, DeliveryRule.verifiedAt ו-Coverage.checkedAt מזינים את בדיקת הטריות (6 שעות למחיר, 30 יום לכיסוי).
- **יומן הסוכן מתגלגל.** נשמרות ריצות של 90 יום אחרונים. ריצות שקשורות להזמנה נשמרות כל עוד ההזמנה קיימת.
- **שלב 2:** מטמון השוק מתמלא משירות מחירים ציבורי באותו מבנה, במקום שכל טלפון יוריד קבצים. הישויות האישיות וישויות הסוכן לא משתנות.
- קוד החיבור לשרת הביניים נשמר ב-SecureStore באנדרואיד, ובאחסון של אפליקציית הרשת באייפון. הוא מאפשר רק שימוש בשרת, מוגבל בקצב, וניתן לביטול מהשרת.
