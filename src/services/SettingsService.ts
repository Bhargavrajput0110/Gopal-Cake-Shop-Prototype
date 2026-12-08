import { prisma } from '@/lib/prisma'
import { SettingResponseDTO, CreateSettingDTO } from '@/dtos/SettingsSchemas'

/**
 * Shared whitelist of legitimate global configuration keys used by the Admin Settings UI,
 * StorefrontEngine, Chef packing checklist, and system seed defaults.
 */
export const ALLOWED_SETTING_KEYS = new Set<string>([
  // Admin Settings UI — Store Operations
  'maintenance_mode',
  'auto_assign_drivers',
  'mango_fusion_active',
  'strawberry_fusion_active',
  // Admin Settings UI — Logistics & Delivery
  'delivery_radius_km',
  'flat_delivery_fee',
  'free_delivery_threshold',
  // Admin Settings UI — Business & Payments
  'accept_cod',
  'advance_payment_percentage',
  // StorefrontEngine & Core System Settings
  'GST_RATE',
  'DELIVERY_CHARGE',
  'STORE_ACCEPTING_ORDERS',
  'customerImageRetentionDays',
  'whatsappEnabled',
  'couponEnabled',
  'delayThresholdMinutes',
  'packing_checklist',
])

export class SettingsService {
  static async listSettings(): Promise<SettingResponseDTO[]> {
    const settings = await prisma.settings.findMany({
      orderBy: { key: 'asc' },
    })

    return settings.map((s) => ({
      id: s.id,
      key: s.key,
      value: s.value,
      description: s.description,
      updatedAt: s.updatedAt.toISOString(),
    }))
  }

  // Alias for legacy v1 routes
  static async getSettings(): Promise<SettingResponseDTO[]> {
    return this.listSettings()
  }

  static async getSettingValueByKey(key: string, defaultValue: string): Promise<string> {
    const s = await prisma.settings.findUnique({ where: { key } })
    return s?.value ?? defaultValue
  }

  static async updateSettingByKey(key: string, data: Partial<CreateSettingDTO>, actorId?: string): Promise<SettingResponseDTO> {
    const s = await prisma.$transaction(async (tx) => {
      const updated = await tx.settings.upsert({
        where: { key },
        update: data,
        create: {
          key,
          value: data.value || '',
          description: data.description || '',
        }
      })
      
      if (actorId) {
        await tx.auditLog.create({
          data: {
            action: 'UPDATE_SETTING',
            tableName: 'SETTINGS',
            recordId: updated.id,
            actorId: actorId,
            newValue: JSON.parse(JSON.stringify(data))
          }
        })
      }
      return updated
    })

    return {
      id: s.id,
      key: s.key,
      value: s.value,
      description: s.description,
      updatedAt: s.updatedAt.toISOString(),
    }
  }

  static async getSettingById(id: string): Promise<SettingResponseDTO | null> {
    const s = await prisma.settings.findUnique({ where: { id } })
    if (!s) return null

    return {
      id: s.id,
      key: s.key,
      value: s.value,
      description: s.description,
      updatedAt: s.updatedAt.toISOString(),
    }
  }

  static async createSetting(data: CreateSettingDTO): Promise<SettingResponseDTO> {
    const s = await prisma.settings.create({ data })
    return {
      id: s.id,
      key: s.key,
      value: s.value,
      description: s.description,
      updatedAt: s.updatedAt.toISOString(),
    }
  }

  static async updateSetting(id: string, data: Partial<CreateSettingDTO>): Promise<SettingResponseDTO> {
    const s = await prisma.settings.update({ where: { id }, data })
    return {
      id: s.id,
      key: s.key,
      value: s.value,
      description: s.description,
      updatedAt: s.updatedAt.toISOString(),
    }
  }

  static async deleteSetting(id: string): Promise<void> {
    await prisma.settings.delete({ where: { id } })
  }
}
