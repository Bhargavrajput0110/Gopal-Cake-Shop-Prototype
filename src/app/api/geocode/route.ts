import { NextResponse } from 'next/server';

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const latRaw = searchParams.get('lat');
    const lngRaw = searchParams.get('lng');
    const key = process.env.GOOGLE_MAPS_API_KEY || process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY;

    const lat = latRaw !== null ? Number(latRaw) : NaN;
    const lng = lngRaw !== null ? Number(lngRaw) : NaN;

    if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
      return NextResponse.json({ status: 'ERROR', error_message: 'Invalid coordinates' }, { status: 400 });
    }

    if (!key) {
      return NextResponse.json({ status: 'ERROR', error_message: 'Geocoding service not configured' }, { status: 503 });
    }

    const res = await fetch(`https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(key)}`);
    const data = await res.json();
    return NextResponse.json(data);
  } catch (error) {
    console.error('Geocoding proxy error:', error);
    return NextResponse.json({ status: 'ERROR', error_message: 'Internal server error connecting to Google Maps.' }, { status: 500 });
  }
}
