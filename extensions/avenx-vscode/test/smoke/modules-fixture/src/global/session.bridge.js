import { bridge } from 'avenx-core/runtime';
import prefs from './prefs.bridge.js';

export default bridge({
  state: {
    value: '',
  },

  get theme() {
    return prefs.theme;
  },

  setValue(newValue) {
    this.value = newValue;
    this.emit('change', newValue);
  },
});
