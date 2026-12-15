# הגדרה חד-פעמית: מפתחות וסודות

מפתחות לא נכתבים בצ'אט, בקוד או בקובץ. כל מפתח נשמר רק במקום שבו משתמשים בו.

| סוד | איפה הוא נשמר | מתי צריך |
|---|---|---|
| `ANTHROPIC_API_KEY` | ב-Cloudflare, כסוד של ה-Worker `sali` | עכשיו (שרת הביניים) |
| `DEVICE_TOKENS` | ב-Cloudflare, כסוד של ה-Worker `sali` | בשלב M6 (הבוט). עד אז השרת דוחה כל בקשה, וזה מכוון |
| `FEED_UPLOAD_CODE` | ב-Cloudflare, כסוד של ה-Worker `sali`, ואותו קוד בהגדרות של אפליקציית האנדרואיד | כדי שהמחירים של ויקטורי, קרפור וחצי חינם יגיעו גם לאייפון |
| `GH_DISPATCH_TOKEN` | ב-Cloudflare, כסוד של ה-Worker `sali` | כדי שמחירי רמי לוי ושופרסל יתעדכנו כל שעתיים |
| `EXPO_TOKEN` | ב-GitHub Secrets של הריפו | עכשיו (בניית ה-APK לאנדרואיד) |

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

## קוד חיבור לשיתוף מחירים (ויקטורי, קרפור, חצי חינם)

1. ממציאים קוד: לפחות 16 תווים, אותיות ומספרים, למשל מנהל הסיסמאות של הטלפון ("יצירת סיסמה").
2. ב-Cloudflare: Workers & Pages ← `sali` ← Settings ← Variables and secrets ← Add. Type: **Secret**. Name: `FEED_UPLOAD_CODE`. Value: הקוד. Deploy.
3. באפליקציית האנדרואיד: הגדרות ← "קוד חיבור" ← מדביקים את אותו קוד ← "איסוף מחירים עכשיו".

הקוד מאפשר רק העלאה של קובצי מחירים ציבוריים. הוא לא פותח שום דבר אחר.

## עדכון אוטומטי של רמי לוי ושופרסל (GH_DISPATCH_TOKEN)

השעון של Cloudflare מפעיל כל שעתיים את בניית המחירים ב-GitHub. לזה צריך טוקן GitHub מוגבל:

1. ב-GitHub: Settings ← Developer settings ← Personal access tokens ← Fine-grained tokens ← Generate new token.
2. Repository access: **Only select repositories** ← `Sali`. Permissions ← Repository permissions ← **Actions: Read and write**. שום הרשאה אחרת.
3. Expiration: שנה (המקסימום). רשמו ביומן תזכורת לחדש לפני שהוא פג: טוקן שפג עוצר את העדכון בשקט, ובכתובת `/health` של השרת יופיע `lastDispatch.status` 401.
4. ב-Cloudflare: Workers & Pages ← `sali` ← Settings ← Variables and secrets ← Add. Type: **Secret**. Name: `GH_DISPATCH_TOKEN`. Value: הטוקן. Deploy.

## 2. Expo (בניית ה-APK)

1. expo.dev ← Account settings ← Access tokens ← Create token. שם: `sali-github`.
2. ב-GitHub: Settings ← Secrets and variables ← Actions ← New repository secret, בשם `EXPO_TOKEN`.
3. Actions ← android-apk ← Run workflow. הבנייה לוקחת 10 עד 20 דקות. קישור ההורדה מופיע בסיכום הריצה ובענף `builds`.

## כתובות

| מה | כתובת |
|---|---|
| האפליקציה לאייפון (Safari ← שיתוף ← הוספה למסך הבית) | https://sali-app.barak121.workers.dev |
| קובץ המחירים | https://sali-feed.barak121.workers.dev/index.json |
| שרת הביניים ל-AI | https://sali.barak121.workers.dev/health |

שלושתם נבנים אוטומטית ב-Cloudflare Workers Builds: `sali-app` ו-`sali` מכל דחיפה ל-main, ו-`sali-feed` מכל עדכון של הענף `feed`. מצב שלושתם נכתב לענף `status` (workflow `smoke`).

## הגנה

שרת הביניים דוחה כל בקשה בלי קוד מכשיר מוכר (`DEVICE_TOKENS`), כך שהמפתח מוגן גם לפני שהאפליקציה קיימת. השרת לא שומר תוכן של בקשות ותשובות.
