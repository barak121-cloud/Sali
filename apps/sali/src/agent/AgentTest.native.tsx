import { useSafeAreaInsets } from "react-native-safe-area-context";
// Android agent test (M0 spike b, first part): the chain's own site in a WebView,
// cookie rule, login state, search one basket item, add it to the cart, stop.
// It never goes to checkout: the guard blocks navigation and the in-page guard blocks clicks.
import React, { useCallback, useRef, useState } from "react";
import { ScrollView, View } from "react-native";
import { WebView as RNWebView, type WebViewMessageEvent } from "react-native-webview";

// react-native-webview 14 class typings do not resolve under React 19.3 types; props are checked at runtime.
const WebView = RNWebView as unknown as React.ComponentType<any>;
type WebViewHandle = { injectJavaScript: (js: string) => void };
import * as Clipboard from "expo-clipboard";
import { chainNames, chainSites, guard, isSharedBarcode } from "@sali/core";
import { useApp } from "@/state/AppState";
import { Banner, Card, PrimaryButton, T, TextButton } from "@/components/ui";
import { space, useColors } from "@/theme";
import { clickAddScript, cookieScript, findProductScript, loginStateScript, pageGuardScript, searchUrl } from "./pageScripts";

type Step = "idle" | "cookies" | "login" | "search" | "product" | "add" | "done";

export default function AgentTest({ chainId: initial }: { chainId?: string }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { basket } = useApp();
  const [chainId, setChainId] = useState(initial && chainSites[initial] ? initial : "shufersal");
  const [log, setLog] = useState<string[]>([]);
  const [step, setStep] = useState<Step>("idle");
  const [blockedMsg, setBlockedMsg] = useState<string | null>(null);
  const web = useRef<WebViewHandle>(null);
  const started = useRef(0);
  const testItem = basket.find((b) => b.qty > 0 && isSharedBarcode(b.code) && (!b.codeChain || b.codeChain === chainId));

  const add = useCallback((line: string) => {
    const secs = started.current ? ((Date.now() - started.current) / 1000).toFixed(1) : "0.0";
    setLog((l) => [...l, `${secs}s ${line}`]);
  }, []);

  const run = () => {
    setLog([]);
    started.current = Date.now();
    add(`רשת: ${chainNames[chainId]} · אנדרואיד WebView`);
    setStep("cookies");
    web.current?.injectJavaScript(cookieScript);
  };

  const onMessage = (e: WebViewMessageEvent) => {
    let m: any;
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (m.type === "blocked") {
      setBlockedMsg("סלי לא לוחץ על תשלום, אישור הזמנה או הגדרות חשבון. את זה עושים באתר או באפליקציה של הרשת.");
      add(`נחסם: לחיצה על "${m.label}"`);
      return;
    }
    if (m.type === "cookies" && step === "cookies") {
      add(m.banner ? `באנר עוגיות: ${m.action === "reject" ? "נדחו לא הכרחיות" : m.action === "accept" ? "אושרו" : "לא נמצא כפתור"}` : "באנר עוגיות: לא הופיע");
      setStep("login");
      setTimeout(() => web.current?.injectJavaScript(loginStateScript), 800);
    } else if (m.type === "login" && step === "login") {
      add(`מצב התחברות: ${m.loggedIn === true ? "מחובר" : m.loggedIn === false ? "לא מחובר" : "לא ברור"}`);
      if (!testItem) {
        add("אין בסל פריט עם ברקוד לבדיקה. מוסיפים פריט ומריצים שוב.");
        setStep("done");
        return;
      }
      const url = searchUrl(chainId, testItem.code);
      const g = guard({ chainId, kind: "navigate", url });
      if (!g.allowed) {
        add(`חיפוש נחסם (${g.reason})`);
        setStep("done");
        return;
      }
      add(`חיפוש ברקוד ${testItem.code}`);
      setStep("search");
      web.current?.injectJavaScript(`window.location.href = ${JSON.stringify(url)}; true;`);
    } else if (m.type === "product" && step === "product") {
      add(`מוצר: ${m.foundCode || m.foundName ? "נמצא" : "לא נמצא"} · כפתורי הוספה: ${m.addButtons}${m.addLabel ? ` ("${m.addLabel}")` : ""}`);
      if (!m.addButtons) {
        setStep("done");
        add("עצירה: אין כפתור הוספה גלוי (ייתכן שצריך להתחבר או לבחור כתובת)");
        return;
      }
      const g = guard({ chainId, kind: "click", url: chainSites[chainId], label: m.addLabel ?? "" });
      if (!g.allowed) {
        add(`הוספה נחסמה (${g.reason})`);
        setStep("done");
        return;
      }
      setStep("add");
      web.current?.injectJavaScript(clickAddScript);
    } else if (m.type === "added" && step === "add") {
      add(`הוספה לעגלה: ${m.clicked ? "נלחץ" : "לא נלחץ"} · מונה עגלה: ${m.cartBadge ?? "לא זוהה"}`);
      add("עצירה לפני תשלום. בדקו שהפריט מופיע בעגלה באתר ובאפליקציה של הרשת.");
      setStep("done");
    }
  };

  return (
    <View style={{ flex: 1 }}>
      <View style={{ padding: space.m, gap: space.s }}>
        <View style={{ flexDirection: "row", gap: space.l, alignItems: "center" }}>
          {Object.keys(chainSites).map((id) => (
            <TextButton key={id} title={chainNames[id]} color={id === chainId ? c.tint : c.textSecondary} onPress={() => { setChainId(id); setStep("idle"); }} />
          ))}
        </View>
        <T variant="footnote" color={c.textSecondary}>
          אפשר להתחבר לאתר כאן עם הסיסמה שלכם. סלי לא קורא ולא שומר אותה בבדיקה הזו.
        </T>
        {blockedMsg && <Banner tone="warning">{blockedMsg}</Banner>}
        <PrimaryButton title={step === "idle" || step === "done" ? "הרצת בדיקה" : "רץ…"} disabled={step !== "idle" && step !== "done"} onPress={run} />
      </View>
      <View style={{ flex: 1, borderTopWidth: 1, borderColor: c.separator, paddingBottom: insets.bottom }}>
        <WebView
          ref={web}
          source={{ uri: chainSites[chainId] }}
          key={chainId}
          originWhitelist={["*"]}
          geolocationEnabled={false}
          mediaCapturePermissionGrantType="deny"
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled={false}
          setSupportMultipleWindows={false}
          injectedJavaScriptBeforeContentLoaded={pageGuardScript()}
          onMessage={onMessage}
          onShouldStartLoadWithRequest={(req: { url: string; isTopFrame?: boolean }) => {
            // Empty frames (about:blank) may load inside the page; nothing else that is not http(s),
            // and no other app is ever opened from here (market://, whatsapp://, sali://…).
            if (/^about:(blank|srcdoc)$/.test(req.url)) return req.isTopFrame === false;
            if (!req.url.startsWith("http")) return false;
            const g = guard({ chainId, kind: "navigate", url: req.url });
            if (!g.allowed && req.isTopFrame !== false) add(`ניווט נחסם (${g.reason}): ${new URL(req.url).hostname}`);
            // Android does not report isTopFrame: undefined counts as top-level.
            return g.allowed || req.isTopFrame === false;
          }}
          onLoadEnd={() => {
            if (step === "search") {
              setStep("product");
              const words = (testItem?.name ?? "").split(" ").filter((w) => w.length > 2).slice(0, 2);
              setTimeout(() => web.current?.injectJavaScript(findProductScript(testItem!.code, words)), 2500);
            }
          }}
        />
      </View>
      {log.length > 0 && (
        <Card style={{ margin: space.m, maxHeight: 200 }}>
          <ScrollView contentContainerStyle={{ padding: space.m, gap: 2 }}>
            {log.map((l, i) => (
              <T key={i} variant="footnote">
                {l}
              </T>
            ))}
            <TextButton title="העתקת היומן (בלי פרטים אישיים)" onPress={() => void Clipboard.setStringAsync(log.join("\n"))} />
          </ScrollView>
        </Card>
      )}
    </View>
  );
}
