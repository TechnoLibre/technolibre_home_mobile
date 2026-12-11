import { describe, expect, it } from "vitest";
import type { CardContent, WifiConfig } from "../services/card/content";
import { toNdef } from "../services/card/nfcEncode";
import { hasWifiPassword, maskWifi, parseWifi, wifiString } from "../services/card/wifi";
import { recordSecrets } from "../services/nfc/composer";
import { decodeRecord, textRecord, toWire } from "../services/nfc/ndef";

function cfg(ssid: string, password: string): WifiConfig {
  return { ssid, security: "wpa", password, hidden: false };
}

describe("wifiString", () => {
  it("writes WPA, SAE and open networks", () => {
    expect(wifiString({ ssid: "Atelier-Exemple", security: "wpa", password: "motdepasse1", hidden: false })).toBe(
      "WIFI:T:WPA;S:Atelier-Exemple;P:motdepasse1;H:false;;",
    );
    expect(wifiString({ ssid: "Atelier-Exemple", security: "sae", password: "motdepasse1", hidden: true })).toBe(
      "WIFI:T:SAE;S:Atelier-Exemple;P:motdepasse1;H:true;;",
    );
    expect(wifiString({ ssid: "Café libre", security: "open", password: "", hidden: false })).toBe(
      "WIFI:T:nopass;S:Café libre;H:false;;",
    );
  });

  it("writes WEP as T:WEP", () => {
    expect(wifiString({ ssid: "Atelier-Exemple", security: "wep", password: "abcde", hidden: false })).toBe(
      "WIFI:T:WEP;S:Atelier-Exemple;P:abcde;H:false;;",
    );
  });

  it('escapes backslash first, then ; , : "', () => {
    expect(wifiString({ ssid: "a\\b;c", security: "wpa", password: 'p:q,r"s', hidden: false })).toBe(
      'WIFI:T:WPA;S:a\\\\b\\;c;P:p\\:q\\,r\\"s;H:false;;',
    );
  });

  it("quotes even-length hex values", () => {
    expect(wifiString({ ssid: "CAFE1234", security: "wpa", password: "12345678", hidden: false })).toBe(
      'WIFI:T:WPA;S:"CAFE1234";P:"12345678";H:false;;',
    );
    expect(wifiString({ ssid: "CAFE123", security: "open", password: "", hidden: false })).toContain("S:CAFE123;");
  });
});

describe("parseWifi", () => {
  it("round-trips every special character, accents and emoji", () => {
    for (const c of [
      cfg('a\\b;c,d:e"f', "é;ü\\🔑"),
      cfg("CAFE1234", "00ff00ff"),
      cfg('"quoted"', '"12"'),
      { ...cfg("Réseau 🌐", ""), security: "open" as const },
      { ...cfg("Atelier-Exemple", "motdepasse1"), security: "sae" as const, hidden: true },
    ])
      expect(parseWifi(wifiString(c))).toEqual({ config: c, connectable: true });
  });

  it("reads fields in any order and any case", () => {
    expect(parseWifi("wifi:p:x1;s:Lab;t:wpa;h:TRUE;;")?.config).toEqual({
      ssid: "Lab",
      security: "wpa",
      password: "x1",
      hidden: true,
    });
  });

  it("ignores unknown fields", () => {
    expect(parseWifi("WIFI:X:1;T:WPA;S:Lab;Z:;P:x;;")).toEqual({ config: cfg("Lab", "x"), connectable: true });
  });

  it("maps every T value", () => {
    expect(parseWifi("WIFI:T:WPA2;S:Lab;P:x;;")?.config.security).toBe("wpa");
    expect(parseWifi("WIFI:T:WPA3;S:Lab;P:x;;")?.config.security).toBe("sae");
    expect(parseWifi("WIFI:T:nopass;S:Lab;;")?.config.security).toBe("open");
    expect(parseWifi("WIFI:S:Lab;;")).toEqual({ config: { ...cfg("Lab", ""), security: "open" }, connectable: true });
    expect(parseWifi("WIFI:S:Lab;P:x;;")).toEqual({ config: cfg("Lab", "x"), connectable: true });
  });

  it("refuses an empty SSID and a missing prefix", () => {
    expect(parseWifi("WIFI:T:WPA;S:;P:x;;")).toBeNull();
    expect(parseWifi("WIFI:T:WPA;P:x;;")).toBeNull();
    expect(parseWifi("T:WPA;S:Lab;;")).toBeNull();
  });

  it("marks enterprise and unknown types not connectable", () => {
    expect(parseWifi("WIFI:T:WPA2-EAP;S:Lab;E:PEAP;P:x;;")?.connectable).toBe(false);
    expect(parseWifi("WIFI:T:WPA;S:Lab;PH2:MSCHAPV2;;")?.connectable).toBe(false);
    expect(parseWifi("WIFI:T:XYZ;S:Lab;;")).toEqual({ config: cfg("Lab", ""), connectable: false });
  });

  it("accepts WEP on reading", () => {
    expect(parseWifi("WIFI:T:WEP;S:Lab;P:abcde;;")?.config.security).toBe("wep");
  });

  it("keeps a P given with T:nopass", () => {
    expect(parseWifi("WIFI:T:nopass;S:Lab;P:x;;")?.config).toEqual({
      ssid: "Lab",
      security: "open",
      password: "x",
      hidden: false,
    });
  });

  it("reads a lone backslash ending the text as itself", () => {
    expect(parseWifi("WIFI:T:WPA;S:Lab;P:secret\\")?.config.password).toBe("secret\\");
  });
});

describe("maskWifi", () => {
  it("maskWifi empties only P", () => {
    expect(maskWifi("WIFI:T:WPA;S:Lab;P:se\\;cret;H:false;;")).toBe("WIFI:T:WPA;S:Lab;P:;H:false;;");
    expect(maskWifi("WIFI:T:nopass;S:Lab;;")).toBe("WIFI:T:nopass;S:Lab;;");
  });

  it("empties P in any case, every P, and leaves a text without the prefix alone", () => {
    expect(maskWifi("wifi:s:Lab;p:x1;P:y2;;")).toBe("wifi:s:Lab;p:;P:;;");
    expect(maskWifi("WIFI:T:WPA;S:;P:x;;")).toBe("WIFI:T:WPA;S:;P:;;");
    expect(maskWifi("P:x;")).toBe("P:x;");
  });

  it("empties a password that ends the text with a lone backslash", () => {
    expect(maskWifi("WIFI:T:WPA;S:Lab;P:secret\\")).toBe("WIFI:T:WPA;S:Lab;P:");
    expect(hasWifiPassword("WIFI:T:WPA;S:Lab;P:secret\\")).toBe(true);
  });

  it("swallows the pieces an unescaped ; cuts from a password", () => {
    expect(maskWifi("WIFI:T:WPA;S:Lab;P:abc;def;H:false;;")).toBe("WIFI:T:WPA;S:Lab;P:;H:false;;");
    expect(maskWifi("WIFI:T:WPA;S:Lab;P:abc;d:ef;;")).toBe("WIFI:T:WPA;S:Lab;P:;;");
    expect(maskWifi('WIFI:T:WPA;S:Lab;P:"a;b";;')).toBe("WIFI:T:WPA;S:Lab;P:;;");
    expect(maskWifi("WIFI:P:a;b;s:Lab;;")).toBe("WIFI:P:;s:Lab;;");
    expect(maskWifi("WIFI:S:Lab;P:a;b")).toBe("WIFI:S:Lab;P:");
  });

  it("hasWifiPassword is true only for a non-empty P", () => {
    expect(hasWifiPassword("WIFI:T:WPA;S:Lab;P:x;;")).toBe(true);
    expect(hasWifiPassword("WIFI:T:WPA;S:Lab;P:;;")).toBe(false);
    expect(hasWifiPassword("WIFI:T:nopass;S:Lab;;")).toBe(false);
    expect(hasWifiPassword("P:x;")).toBe(false);
  });
});

describe("Wi-Fi on a card", () => {
  it("toNdef writes a Wi-Fi content as a WIFI: text record", () => {
    const decoded = decodeRecord(toNdef({ kind: "wifi", wifi: cfg("Atelier-Exemple", "motdepasse1") }));
    expect(decoded).toEqual({ kind: "text", text: "WIFI:T:WPA;S:Atelier-Exemple;P:motdepasse1;H:false;;", lang: "" });
  });

  it("recordSecrets flags a Wi-Fi password, not an open network", () => {
    expect(recordSecrets([toWire(textRecord("WIFI:T:WPA;S:Lab;P:x1;;", ""))])).toContain("WIFI:P");
    expect(recordSecrets([toWire(textRecord("WIFI:T:nopass;S:Lab;;", ""))])).not.toContain("WIFI:P");
    expect(recordSecrets([toWire(textRecord("WIFI:T:WPA;S:Lab;P:;;", ""))])).not.toContain("WIFI:P");
    // parseWifi refuses an empty S; the password is still flagged.
    expect(recordSecrets([toWire(textRecord("wifi:S:;p:x1;;", ""))])).toContain("WIFI:P");
    expect(recordSecrets([toWire(textRecord("WIFI:T:WPA;S:Lab;P:secret\\", ""))])).toContain("WIFI:P");
  });

  it("toNdef throws on an unknown kind", () => {
    expect(() => toNdef({ kind: "other" } as unknown as CardContent)).toThrow();
  });
});
