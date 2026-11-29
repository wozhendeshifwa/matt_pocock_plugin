import { createMapBody } from '../../vendor/mattskills-1.8.0-rc.7/lib/mapBody.js'
import { createTicketGrouping } from '../../vendor/mattskills-1.8.0-rc.7/lib/ticketGrouping.js'

const mapBody = createMapBody()
const grouping = createTicketGrouping()

export const normalizeBody = mapBody.normalizeBody
export const parseMapBody = mapBody.parseMapBody
export const mapTicket = mapBody.mapTicket
export const computeLevels = grouping.computeLevels
export const groupTickets = grouping.groupTickets
