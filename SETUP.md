# הגדרה חד-פעמית: מפתחות וסודות

כל המפתחות נכנסים **רק** ל-GitHub Secrets של הריפו. הם לא נכתבים בצ'אט, בקוד או בקובץ.

**איפה מוסיפים סוד:** בריפו `sali` ב-GitHub: Settings ← Secrets and variables ← Actions ← New repository secret. בשדה Name כותבים את השם בדיוק כמו בטבלה, ובשדה Secret מדביקים את הערך.

| שם הסוד | מאיפה | מתי צריך |
|---|---|---|
| `ANTHROPIC_API_KEY` | Claude Console | עכשיו (שרת הביניים) |
| `CLOUDFLARE_API_TOKEN` | Cloudflare | עכשיו (שרת הביניים) |
| `CLOUDFLARE_ACCOUNT_ID` | Cloudflare | עכשיו (שרת הביניים) |
| `EXPO_TOKEN` | Expo | בשלב M4 (בניית האפליקציה לאנדרואיד) |

## 1. מפתח Anthropic

1. נכנסים ל-https://platform.claude.com ומתחברים.
2. פותחים את דף מפתחות ה-API: https://platform.claude.com/settings/keys
3. Create key. שם: `sali-proxy`. תוקף: לבחירתך.
4. מעתיקים את המפתח (מתחיל ב-`sk-ant-`). הוא מוצג **פעם אחת בלבד**.
5. מוסיפים אותו כסוד `ANTHROPIC_API_KEY`.
6. מגדירים תקרת הוצאה חודשית: https://platform.claude.com/spending/spend-limits

## 2. Cloudflare

1. נכנסים פעם אחת ל-Workers & Pages בדשבורד (זה מפעיל את כתובת ה-workers.dev של החשבון).
2. **Account ID:** באותו דף, באזור Account Details, כפתור ההעתקה ליד Account ID. מוסיפים כסוד `CLOUDFLARE_ACCOUNT_ID`.
3. **API Token:** My Profile ← API Tokens ← Create Token ← התבנית **Edit Cloudflare Workers** ← Use template ← Continue to summary ← Create Token. מעתיקים ומוסיפים כסוד `CLOUDFLARE_API_TOKEN`.

## 3. Expo (רק בשלב M4)

expo.dev ← Account settings ← Access tokens ← Create token. מוסיפים כסוד `EXPO_TOKEN`.

## אחרי שהסודות בפנים

ב-GitHub: Actions ← ai-proxy ← Run workflow. אם הכול תקין, בסוף הריצה מופיעה כתובת השרת, ובדיקת התקינות מחזירה `ok: true`. שרת הביניים דוחה כל בקשה בלי קוד מכשיר, כך שהמפתח מוגן גם לפני שהאפליקציה קיימת.
