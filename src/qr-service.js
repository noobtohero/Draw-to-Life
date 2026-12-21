import QRCode from 'qrcode';

// High-contrast PNG QR code, square, quiet zone included.
export async function createQrPng(text, sizePx) {
  return QRCode.toBuffer(text, {
    type: 'png',
    width: sizePx,
    margin: 2,
    errorCorrectionLevel: 'M',
    color: { dark: '#000000', light: '#ffffff' },
  });
}
