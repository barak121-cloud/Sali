# הגדרה חד-פעמית: מפתחות וסודות

מפתחות לא נכתבים בצ'אט, בקוד או בקובץ. כל מפתח נשמר רק במקום שבו משתמשים בו.

| סוד | איפה הוא נשמר | מתי צריך |
|---|---|---|
| `ANTHROPIC_API_KEY` | ב-Cloudflare, כסוד של ה-Worker `sali` | עכשיו (שרת הביניים) |
| `DEVICE_TOKENS` | ב-Cloudflare, כסוד של ה-Worker `sali` | בשלב M6 (הבוט). עד אז השרת דוחה כל בקשה, וזה מכוון |
| `EXPO_TOKEN` | ב-GitHub Secrets של הריפו | בשלב M4 (בניית האפליקציה לאנדרואיד) |

## איך שרת הביניים עולה לאוויר

Cloudflare מחובר לריפו (Workers Builds). כל דחיפה ל-main בונה ומעלה את ה-Worker `sali` מהתיקייה `services/ai-proxy`. אין צורך בטוקן של Cloudflare ב-GitHub. GitHub Actions רק מריץ את הבדיקות של השרת.

כתובת השרת: https://sali.barak121.workers.dev
בדיקת תקינות: https://sali.barak121.workers.dev/health

## 1. מפתח Anthropic

1. נכנסים ל-https://platform.claude.com/settings/keys
2. Create key. שם: `sali-proxy`.
3. מעתיקים את המפתח (מתחיל ב-`sk-ant-`). הוא מוצג **פעם אחת בלבד**.
4. ב-Cloudflare: Workers & Pages ← `sali` ← Settings ← Variables and secrets ← Add.
5. Type: **Secret**. Name: `ANTHROPIC_API_KEY`. Value: מדביקים את המפתח. לוחצים Deploy.
6. מגדירים תקרת הוצאה חודשית: https://platform.claude.com/spending/spend-limits

אחרי זה, בדיקת התקינות מחזירה `"keyConfigured": true`.

## 2. Expo (רק בשלב M4)

expo.dev ← Account settings ← Access tokens ← Create token. מוסיפים ב-GitHub: Settings ← Secrets and variables ← Actions ← New repository secret, בשם `EXPO_TOKEN`.

## הגנה

שרת הביניים דוחה כל בקשה בלי קוד מכשיר מוכר (`DEVICE_TOKENS`), כך שהמפתח מוגן גם לפני שהאפליקציה קיימת. השרת לא שומר תוכן של בקשות ותשובות.
