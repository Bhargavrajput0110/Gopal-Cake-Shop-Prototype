import { withApiHandler } from '@/lib/withApiHandler'
import { SettingsService, ALLOWED_SETTING_KEYS } from '@/services/SettingsService'
import { UpdateSettingSchema } from '@/dtos/SettingsSchemas'
import { successResponse, errorResponse } from '@/lib/apiUtils'

/**
 * @swagger
 * /api/v1/settings:
 *   get:
 *     summary: Retrieve global settings
 *     description: Managers and Admins can view settings.
 *     responses:
 *       200:
 *         description: Settings list
 */
export const GET = withApiHandler(async ({ appRole, requestId }) => {
  if (appRole !== 'ADMIN' && appRole !== 'MANAGER') {
    return errorResponse('Forbidden', 'FORBIDDEN', 403, [], requestId)
  }

  const settings = await SettingsService.getSettings()
  return successResponse(settings, 'Settings fetched successfully', requestId)
})

/**
 * @swagger
 * /api/v1/settings:
 *   put:
 *     summary: Update a global setting
 *     description: Only Admins can update settings.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               key:
 *                 type: string
 *               value:
 *                 type: string
 *               description:
 *                 type: string
 *     responses:
 *       200:
 *         description: Setting updated
 */
export const PUT = withApiHandler(async ({ req, user, appRole, requestId }) => {
  if (appRole !== 'ADMIN') {
    return errorResponse('Forbidden', 'FORBIDDEN', 403, [], requestId)
  }

  let body: any
  try {
    body = await req.json()
  } catch {
    return errorResponse('Invalid JSON body', 'VALIDATION_ERROR', 400, [], requestId)
  }
  const data = UpdateSettingSchema.parse(body)

  if (!data.key) {
    return errorResponse('Key is required', 'VALIDATION_ERROR', 400, [], requestId)
  }

  if (!ALLOWED_SETTING_KEYS.has(data.key)) {
    return errorResponse(`Invalid or unknown setting key: ${data.key}`, 'VALIDATION_ERROR', 400, [], requestId)
  }

  const updatedSetting = await SettingsService.updateSettingByKey(data.key, data, user.id)
  
  // Cache invalidation (removed for Next 16 compat)
  // revalidateTag('settings')

  return successResponse(updatedSetting, 'Setting updated successfully', requestId)
})

/**
 * @swagger
 * /api/v1/settings:
 *   post:
 *     summary: Create a global setting
 */
export const POST = withApiHandler(async ({ req, user, appRole, requestId }) => {
  if (appRole !== 'ADMIN') {
    return errorResponse('Forbidden', 'FORBIDDEN', 403, [], requestId)
  }

  let body: any
  try {
    body = await req.json()
  } catch {
    return errorResponse('Invalid JSON body', 'VALIDATION_ERROR', 400, [], requestId)
  }
  const data = UpdateSettingSchema.parse(body) // Reuse schema or use CreateSettingSchema if diff

  if (!data.key || !data.value) {
    return errorResponse('Key and value are required', 'VALIDATION_ERROR', 400, [], requestId)
  }

  if (!ALLOWED_SETTING_KEYS.has(data.key)) {
    return errorResponse(`Invalid or unknown setting key: ${data.key}`, 'VALIDATION_ERROR', 400, [], requestId)
  }

  const newSetting = await SettingsService.createSetting(data as any)
  return successResponse(newSetting, 'Setting created successfully', requestId)
})
