import { NextResponse } from 'next/server';
import { withApiHandler } from '@/lib/withApiHandler';
import { SettingsService, ALLOWED_SETTING_KEYS } from '@/services/SettingsService';
import { CreateSettingSchema } from '@/dtos/SettingsSchemas';

export const GET = withApiHandler(async (ctx) => {
  if (!ctx.appRole || !['ADMIN', 'MANAGER'].includes(ctx.appRole)) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const settings = await SettingsService.listSettings();
  return NextResponse.json(settings);
});

export const POST = withApiHandler(async (ctx) => {
  if (ctx.appRole !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const body = await ctx.req.json();
  const data = CreateSettingSchema.parse(body);

  if (!ALLOWED_SETTING_KEYS.has(data.key)) {
    return NextResponse.json({ error: `Invalid or unknown setting key: ${data.key}` }, { status: 400 });
  }

  const setting = await SettingsService.createSetting(data);
  return NextResponse.json(setting, { status: 201 });
});
