// Which chains the app can fill a cart in (others: the comparison only, said plainly).
import { chainNames } from "@sali/core";
import { SUPPORTED_FILL_CHAINS } from "@sali/site-scripts";

export const canFill = (chainId: string): boolean => SUPPORTED_FILL_CHAINS.includes(chainId);

export const noFillText = (name: string): string =>
  `מילוי עגלה אוטומטי זמין כרגע רק ב${SUPPORTED_FILL_CHAINS.map((c) => chainNames[c]).join(" וב")}. ב${name} ממלאים את העגלה באתר או באפליקציה של הרשת.`;
