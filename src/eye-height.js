// Gez camera height: limits and label (pure, tested in Node).
export const EYE_MIN = 0.4, EYE_RATE = 0.8; // lowest view (m) and raise / lower speed (m/s)
const GAP = 0.1; // kept free between the camera and the ceiling or lintel above it

export const clampEye = (y, ceil) => Math.max(EYE_MIN, Math.min(y, ceil - GAP));
export const eyeText = (y) => `${y.toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} m`;
