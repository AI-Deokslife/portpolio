import { useEffect, useState } from "react";
import QRCode from "qrcode";

/** 주소를 QR 코드(SVG)로 그린다. 외부 서비스 없이 브라우저에서 생성 */
export function QR({ url, size = 120, dark = "#2b1838" }: { url: string; size?: number; dark?: string }) {
  const [svg, setSvg] = useState("");
  useEffect(() => {
    let alive = true;
    QRCode.toString(url, { type: "svg", margin: 1, errorCorrectionLevel: "M", color: { dark, light: "#ffffff" } })
      .then((s) => alive && setSvg(s))
      .catch(() => alive && setSvg(""));
    return () => {
      alive = false;
    };
  }, [url, dark]);
  return (
    <div
      className="qr"
      style={{ width: size, height: size }}
      role="img"
      aria-label={`QR 코드: ${url}`}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}

export const absoluteUrl = (path: string) => `${window.location.origin}${path}`;
