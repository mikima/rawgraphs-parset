import chart from 'customcharts/parset'
import data from '../datasets/titanic.csv'

// same as parset01-straightribbons, but ribbons drawn as constant-thickness
// bands ("area" shape, via d3-link-area) with a curvature of 0.5
export default {
  chart,
  data,
  dataTypes: {
    Class: 'string',
    Sex: 'string',
    Age: 'string',
    Survived: 'string',
    Freq: 'number',
  },
  mapping: {
    sets: { value: ['Class', 'Sex', 'Age', 'Survived'] },
    size: { value: ['Freq'] },
  },
  visualOptions: {
    width: 800,
    height: 600,
    background: 'white',
    linkShape: 'area',
    tension: 0.5,
  },
}
