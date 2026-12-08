import { NextResponse } from 'next/server';
import { withApiHandler } from '@/lib/withApiHandler';
import { SettingsService, ALLOWED_SETTING_KEYS } from '@/services/SettingsService';
import { CreateSettingSchema } from '@/dtos/SettingsSchemas';

const UpdateSettingSchema = CreateSettingSchema.partial();

export const PATCH = withApiHandler(async (ctx) => {
  if (ctx.appRole !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const body = await ctx.req.json();
  const data = UpdateSettingSchema.parse(body);
  if (data.key !== undefined && !ALLOWED_SETTING_KEYS.has(data.key)) {
    return NextResponse.json({ error: `Invalid or unknown setting key: ${data.key}` }, { status: 400 });
  }
  const id = ctx.params.id;
  const existing = await SettingsService.getSettingById(id);
  if (!existing) {
    return NextResponse.json({ error: 'Setting not found' }, { status: 404 });
  }

  const setting = await SettingsService.updateSetting(id, data);
  return NextResponse.json(setting);
});

export const DELETE = withApiHandler(async (ctx) => {
  if (ctx.appRole !== 'ADMIN') {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  const id = ctx.params.id;
  const existing = await SettingsService.getSettingById(id);
  if (!existing) {
    return NextResponse.json({ error: 'Setting not found' }, { status: 404 });
  }
  await SettingsService.deleteSetting(id);
  return NextResponse.json({ success: true });
});
