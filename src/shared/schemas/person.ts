import { z } from 'zod'

export const PersonRelationshipSchema = z.enum([
  'self',
  'spouse',
  'partner',
  'child',
  'parent',
  'sibling',
  'friend',
  'other'
])

export const PersonRoleSchema = z.enum([
  'executor',
  'trustee',
  'beneficiary',
  'attorney',
  'advisor',
  'healthcare_proxy',
  'power_of_attorney',
  'emergency_contact',
  'guardian',
  'cpa',
  'insurance_agent',
  'banker',
  'employer_hr',
  'doctor',
  'funeral_home',
  'property_manager',
  'business_partner',
  'clergy',
  'other'
])

export const ContactEmailSchema = z.string().trim().max(200).email('Enter a valid email address or leave it blank.').or(z.literal('')).nullable().optional()

export const CreatePersonSchema = z.object({
  contactType: PersonRelationshipSchema.or(PersonRoleSchema).nullable().optional(),
  fullName: z.string().min(1).max(200),
  relationship: PersonRelationshipSchema.or(z.string().trim().min(1).max(100)).nullable().optional(),
  dateOfBirth: z.string().max(32).nullable().optional(),
  phone: z.string().max(50).nullable().optional(),
  email: ContactEmailSchema,
  address: z.string().max(500).nullable().optional(),
  company: z.string().max(200).nullable().optional(),
  website: z.string().max(300).nullable().optional(),
  notes: z.string().max(10000).nullable().optional(),
  roles: z.array(PersonRoleSchema.or(z.string().trim().min(1).max(100))).optional()
})

export const UpdatePersonSchema = z.object({
  contactType: PersonRelationshipSchema.or(PersonRoleSchema).nullable().optional(),
  id: z.string().uuid(),
  fullName: z.string().min(1).max(200).optional(),
  relationship: PersonRelationshipSchema.or(z.string().trim().min(1).max(100)).nullable().optional(),
  dateOfBirth: z.string().max(32).nullable().optional(),
  phone: z.string().max(50).nullable().optional(),
  email: ContactEmailSchema,
  address: z.string().max(500).nullable().optional(),
  company: z.string().max(200).nullable().optional(),
  website: z.string().max(300).nullable().optional(),
  notes: z.string().max(10000).nullable().optional(),
  roles: z.array(PersonRoleSchema.or(z.string().trim().min(1).max(100))).optional(),
  lastReviewedAt: z.string().nullable().optional()
})

export const PersonIdSchema = z.object({
  id: z.string().uuid()
})
