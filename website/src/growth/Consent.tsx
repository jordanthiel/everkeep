export function ConsentPrompt() {
  return (
    <aside data-consent-prompt='' hidden className='consent-prompt'>
      May we measure visits and signup to improve Everkeep?{' '}
      <button data-consent='yes'>Allow analytics</button>
      <button data-consent='no'>Decline</button>
      <a href='#analytics-settings'>Details</a>
    </aside>
  )
}
export function ConsentSettings() {
  return (
    <details id='analytics-settings'>
      <summary>Optional analytics and privacy</summary>
      <p>
        With permission, Everkeep measures visits, campaign tags, experiment views, signup, first saved record
        and verified checkout outcomes. We use a random browser ID. Vault contents and form fields stay out of
        analytics. Detailed events expire after 90 days. You can withdraw and delete this browser’s analytics
        here.
      </p>
      <button type='button' data-consent='yes'>Allow analytics</button>
      <button type='button' data-consent='no'>Decline and delete</button>
      <p role='status' data-consent-status=''></p>
    </details>
  )
}
