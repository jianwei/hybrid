import { definePage } from '../../rn/definePage'

export default definePage('example', () => (require('./ExamplePage') as typeof import('./ExamplePage')).default)
