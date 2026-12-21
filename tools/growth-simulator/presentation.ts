import type {FieldConfig} from './config'
import type {NumericInputs, SimulationResult} from './engine'

export function wholeUnits(field: FieldConfig) {
  return field.unit === 'months' || (field.unit === 'number' && field.key !== 'sellableArea')
}

export function validInput(field: FieldConfig, value: number) {
  return Number.isFinite(value) && value >= field.min && value <= field.max &&
    (!wholeUnits(field) || Number.isInteger(value))
}

// Keep the configured drag increment when possible, but never snap a typed value.
export function sliderStep(field: FieldConfig, value: number) {
  const steps = (value - field.min) / field.step
  if (Math.abs(steps - Math.round(steps)) < 1e-9) return field.step
  return Number.isInteger(value) && Number.isInteger(field.min) ? 1 : 'any'
}

export function metricChange(delta: number, digits: number, formatter: (value: number) => string) {
  const magnitude = Number(Math.abs(delta).toFixed(digits))
  if (!magnitude) return {tone: 'neutral', text: '→ ' + formatter(0)}
  return delta > 0
    ? {tone: 'up', text: '↑ +' + formatter(magnitude)}
    : {tone: 'down', text: '↓ −' + formatter(magnitude)}
}

export function atCpcFloor(fields: FieldConfig[], ...inputs: NumericInputs[]) {
  const field = fields.find((item) => item.key === 'cpc')
  return field !== undefined && inputs.some((input) => input.adSpend > 0 && input.cpc === field.min)
}

export function healthTone(result: SimulationResult, checkInput: boolean) {
  if (result.ebitda < 0) return 'critical'
  if (checkInput || result.ebitdaMargin < 10 || result.breakEvenRevenue === null ||
      result.revenue < result.breakEvenRevenue) return 'watch'
  return 'strong'
}
