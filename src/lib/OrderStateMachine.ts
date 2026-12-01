export type OrderStatus =
  | 'DRAFT'
  | 'NEW'
  | 'CONFIRMED'
  | 'READY'
  | 'OUT_FOR_DELIVERY'
  | 'DELIVERED'
  | 'CANCELLED'
  | 'REFUNDED'
  | 'QUOTE_DRAFT'
  | 'QUOTE_SENT'
  | 'QUOTE_APPROVED'
  | 'QUOTE_EXPIRED'
  | 'QUOTE_REJECTED'
  | 'QUOTE_CONVERTED'
  | 'WAITING_FOR_CHEF'
  | 'CHEF_ACCEPTED'
  | 'MAKING'
  | 'DECORATING'
  | 'READY_FOR_PICKUP'
  | 'PENDING_ASSIGNMENT'
  | 'ASSIGNED_TO_DRIVER'
  | 'PICKED_UP'
  | 'ON_THE_WAY'
  | 'FAILED_DELIVERY'
  | 'COMPLETED'

export type AppRole = 'CUSTOMER' | 'SALESPERSON' | 'CHEF' | 'DELIVERY' | 'MANAGER' | 'ADMIN'

export type DeliveryType = 'DELIVERY' | 'PICKUP'

export type TransitionAction =
  | 'checkout'
  | 'approve'
  | 'chef-accept'
  | 'start-making'
  | 'start-decorating'
  | 'ready'
  | 'assign-driver'
  | 'pick-up'
  | 'on-the-way'
  | 'deliver'
  | 'fail-delivery'
  | 'complete'
  | 'cancel'
  | 'auto-queue'
  | 'send-quote'

export type TransitionConfig = {
  action: TransitionAction
  current: OrderStatus | OrderStatus[]
  next: OrderStatus
  roles: AppRole[]
  requireReason?: boolean
  allowedDeliveryTypes?: DeliveryType[]
}

export const STATE_MACHINE: TransitionConfig[] = [
  { action: 'checkout', current: 'DRAFT', next: 'NEW', roles: ['CUSTOMER', 'SALESPERSON', 'MANAGER'] },
  { action: 'send-quote', current: ['QUOTE_DRAFT', 'QUOTE_SENT'], next: 'QUOTE_SENT', roles: ['SALESPERSON', 'MANAGER', 'ADMIN'] },
  { action: 'approve', current: ['NEW', 'QUOTE_DRAFT', 'QUOTE_SENT'], next: 'WAITING_FOR_CHEF', roles: ['SALESPERSON', 'MANAGER', 'ADMIN'] },
  { action: 'chef-accept', current: 'WAITING_FOR_CHEF', next: 'CHEF_ACCEPTED', roles: ['CHEF', 'ADMIN'] },
  { action: 'start-making', current: 'CHEF_ACCEPTED', next: 'MAKING', roles: ['CHEF', 'ADMIN'] },
  { action: 'start-decorating', current: 'MAKING', next: 'DECORATING', roles: ['CHEF', 'ADMIN'] },
  { action: 'ready', current: ['WAITING_FOR_CHEF', 'CHEF_ACCEPTED', 'MAKING', 'DECORATING', 'READY_FOR_PICKUP'], next: 'READY_FOR_PICKUP', roles: ['CHEF', 'SALESPERSON', 'MANAGER', 'ADMIN'] },
  
  // Delivery Flow
  { action: 'auto-queue', current: 'READY_FOR_PICKUP', next: 'PENDING_ASSIGNMENT', roles: ['ADMIN'], allowedDeliveryTypes: ['DELIVERY'] }, // System internal action
  { action: 'assign-driver', current: ['PENDING_ASSIGNMENT', 'READY_FOR_PICKUP', 'ASSIGNED_TO_DRIVER'], next: 'ASSIGNED_TO_DRIVER', roles: ['DELIVERY', 'ADMIN', 'MANAGER'], allowedDeliveryTypes: ['DELIVERY'] },
  { action: 'pick-up', current: ['ASSIGNED_TO_DRIVER', 'READY_FOR_PICKUP', 'PENDING_ASSIGNMENT'], next: 'PICKED_UP', roles: ['DELIVERY', 'ADMIN', 'MANAGER'], allowedDeliveryTypes: ['DELIVERY'] },
  { action: 'on-the-way', current: ['PICKED_UP', 'ASSIGNED_TO_DRIVER', 'READY_FOR_PICKUP', 'PENDING_ASSIGNMENT', 'OUT_FOR_DELIVERY', 'ON_THE_WAY'], next: 'ON_THE_WAY', roles: ['DELIVERY', 'ADMIN', 'MANAGER'], allowedDeliveryTypes: ['DELIVERY'] },
  { action: 'deliver', current: ['ON_THE_WAY', 'OUT_FOR_DELIVERY', 'PICKED_UP', 'ASSIGNED_TO_DRIVER', 'READY_FOR_PICKUP'], next: 'DELIVERED', roles: ['DELIVERY', 'ADMIN', 'MANAGER'], allowedDeliveryTypes: ['DELIVERY'] },
  { action: 'fail-delivery', current: ['PICKED_UP', 'ON_THE_WAY'], next: 'FAILED_DELIVERY', roles: ['DELIVERY', 'ADMIN'], requireReason: true, allowedDeliveryTypes: ['DELIVERY'] },
  { action: 'complete', current: 'DELIVERED', next: 'COMPLETED', roles: ['SALESPERSON', 'MANAGER', 'ADMIN', 'CHEF', 'DELIVERY'], allowedDeliveryTypes: ['DELIVERY'] }, // System will also trigger this if automated
  
  // Failure Recovery
  { action: 'assign-driver', current: 'FAILED_DELIVERY', next: 'ASSIGNED_TO_DRIVER', roles: ['DELIVERY', 'ADMIN', 'MANAGER', 'SALESPERSON'], allowedDeliveryTypes: ['DELIVERY'] },

  // Pickup Flow
  { action: 'complete', current: 'READY_FOR_PICKUP', next: 'COMPLETED', roles: ['SALESPERSON', 'MANAGER', 'ADMIN', 'CHEF'], allowedDeliveryTypes: ['PICKUP'] },
  
  // Cancellation Flow - Salesperson can cancel prior to kitchen making; Manager/Admin can also cancel in-kitchen/dispatch-pending orders
  {
    action: 'cancel',
    current: [
      'QUOTE_DRAFT',
      'QUOTE_SENT',
      'QUOTE_APPROVED',
      'DRAFT',
      'NEW',
      'WAITING_FOR_CHEF',
      'CHEF_ACCEPTED'
    ],
    next: 'CANCELLED',
    roles: ['SALESPERSON', 'MANAGER', 'ADMIN'],
    requireReason: true
  },
  {
    action: 'cancel',
    current: [
      'MAKING',
      'DECORATING',
      'READY_FOR_PICKUP',
      'PENDING_ASSIGNMENT'
    ],
    next: 'CANCELLED',
    roles: ['MANAGER', 'ADMIN'],
    requireReason: true
  },
]

export class OrderStateMachine {
  static validate(
    action: TransitionAction,
    currentState: OrderStatus,
    role: AppRole,
    deliveryType: DeliveryType
  ): TransitionConfig {
    const matchingStateConfigs = STATE_MACHINE.filter(t =>
      t.action === action &&
      (Array.isArray(t.current) ? t.current.includes(currentState) : t.current === currentState)
    )

    if (matchingStateConfigs.length === 0) {
      throw new Error(`Invalid state transition: Action '${action}' is not allowed from state '${currentState}'`)
    }

    const config = matchingStateConfigs.find(t => t.roles.includes(role))
    if (!config) {
      const roleCanPerformActionElsewhere = STATE_MACHINE.some(
        t => t.action === action && t.roles.includes(role)
      )
      if (roleCanPerformActionElsewhere) {
        throw new Error(`Invalid state transition: Action '${action}' is not allowed from state '${currentState}' for role '${role}'`)
      }
      throw new Error(`Permission denied: Role '${role}' is not allowed to perform action '${action}'`)
    }

    const normDeliveryType = (deliveryType ? (deliveryType as string).toUpperCase() : 'PICKUP') as DeliveryType
    if (config.allowedDeliveryTypes && !config.allowedDeliveryTypes.includes(normDeliveryType)) {
      throw new Error(`Invalid action: Action '${action}' is not allowed for delivery type '${deliveryType}'`)
    }

    return config
  }
}
