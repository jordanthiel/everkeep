// Publish only consented quotes and photos. Empty content renders no section.
export interface Testimonial {
  quote: string
  name: string
  context: string
  photo: string
}
export const testimonials: Testimonial[] = []
