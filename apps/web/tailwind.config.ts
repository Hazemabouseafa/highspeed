import type { Config } from 'tailwindcss';
import smartFleetPreset from '@smart-fleet/config/tailwind/preset';

const config: Config = {
  presets: [smartFleetPreset],
  content: ['./src/**/*.{ts,tsx}'],
};

export default config;
