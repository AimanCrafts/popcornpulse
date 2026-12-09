import { useEffect, useState } from 'react';
import QRCode from 'qrcode';

/** Renders the signed ticket code as a QR image (data: URL, no innerHTML, CSP-friendly). */
export default function TicketQr({ code, size = 200 }) {
  const [src, setSrc] = useState(null);
  useEffect(() => {
    let cancelled = false;
    QRCode.toString(code, { type: 'svg', margin: 1, errorCorrectionLevel: 'M', color: { dark: '#0b0b12', light: '#ffffff' } })
      .then((svg) => !cancelled && setSrc(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`))
      .catch(() => !cancelled && setSrc(null));
    return () => {
      cancelled = true;
    };
  }, [code]);
  return src ? <img className="ticket-qr" src={src} width={size} height={size} alt="Ticket QR code. Show this at the entrance." /> : <div className="ticket-qr placeholder" style={{ width: size, height: size }} />;
}
