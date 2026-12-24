const EARTH_RADIUS_KM = 6371;
const AVERAGE_DELIVERY_SPEED_KMH = 22;
const PICKUP_BUFFER_MINUTES = 5;
const MIN_TRAVEL_MINUTES = 5;

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Computes great-circle distance in kilometers using the Haversine formula.
 */
export function calculateHaversineDistanceKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const dLat = toRadians(lat2 - lat1);
  const dLon = toRadians(lon2 - lon1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRadians(lat1)) *
      Math.cos(toRadians(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((EARTH_RADIUS_KM * c).toFixed(2));
}

export function estimateTravelMinutes(distanceKm: number): number {
  const rawMinutes = Math.ceil((distanceKm / AVERAGE_DELIVERY_SPEED_KMH) * 60) + PICKUP_BUFFER_MINUTES;
  return Math.max(MIN_TRAVEL_MINUTES, rawMinutes);
}

export function calculateDeliveryEtaMinutes(
  prepMinutes: number,
  userLat: number,
  userLng: number,
  restaurantLat: number,
  restaurantLng: number
): { distanceKm: number; travelMinutes: number; etaMinutes: number } {
  const distanceKm = calculateHaversineDistanceKm(
    userLat,
    userLng,
    restaurantLat,
    restaurantLng
  );
  const travelMinutes = estimateTravelMinutes(distanceKm);
  return {
    distanceKm,
    travelMinutes,
    etaMinutes: prepMinutes + travelMinutes
  };
}
