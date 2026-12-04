import type { BrandIconVariant, DevotionalSketchId } from '@bhajami/shared';
import type { ImageSourcePropType } from 'react-native';

/* eslint-disable @typescript-eslint/no-require-imports */
export const BRAND_ICON_ASSETS: Record<BrandIconVariant, ImageSourcePropType> = {
  gold: require('../../assets/brand/icon-gold.png'),
  terracotta: require('../../assets/brand/icon-terracotta.png'),
  green: require('../../assets/brand/icon-green.png'),
  blue: require('../../assets/brand/icon-blue.png'),
  sandalwood: require('../../assets/brand/icon-sandalwood.png'),
  'indigo-gold': require('../../assets/brand/icon-indigo-gold.png'),
  'crimson-brass': require('../../assets/brand/icon-crimson-brass.png'),
  lavender: require('../../assets/brand/icon-lavender.png'),
  'royal-saffron': require('../../assets/brand/icon-royal-saffron.png'),
  'sapphire-saffron': require('../../assets/brand/icon-sapphire-saffron.png'),
};

/* eslint-disable @typescript-eslint/no-require-imports */
export const SKETCH_MASK_ASSETS: Record<DevotionalSketchId, ImageSourcePropType> = {
  '01-krishna-idol': require('../../assets/sketch/mask-01-krishna-idol.png'),
  '02-double-abhaya': require('../../assets/sketch/mask-02-double-abhaya.png'),
  '03-chin-rest-smile': require('../../assets/sketch/mask-03-chin-rest-smile.png'),
  '04-serene-closeup': require('../../assets/sketch/mask-04-serene-closeup.png'),
  '05-radiant-joy': require('../../assets/sketch/mask-05-radiant-joy.png'),
  '06-contemplative-hand': require('../../assets/sketch/mask-06-contemplative-hand.png'),
  '07-lingam-darshan': require('../../assets/sketch/mask-07-lingam-darshan.png'),
  '08-abhaya-letter': require('../../assets/sketch/mask-08-abhaya-letter.png'),
  '09-walking-shadow': require('../../assets/sketch/mask-09-walking-shadow.png'),
  '10-young-sai-standing': require('../../assets/sketch/mask-10-young-sai-standing.png'),
  '11-blessing-smile-closeup': require('../../assets/sketch/mask-11-blessing-smile-closeup.png'),
  '12-serene-listening': require('../../assets/sketch/mask-12-serene-listening.png'),
  '13-ecstatic-bhajan': require('../../assets/sketch/mask-13-ecstatic-bhajan.png'),
  '14-silence-contemplation': require('../../assets/sketch/mask-14-silence-contemplation.png'),
};

/* eslint-disable @typescript-eslint/no-require-imports */
export const SKETCH_DARK_MASK_ASSETS: Record<DevotionalSketchId, ImageSourcePropType> = {
  '01-krishna-idol': require('../../assets/sketch/mask-dark-01-krishna-idol.png'),
  '02-double-abhaya': require('../../assets/sketch/mask-dark-02-double-abhaya.png'),
  '03-chin-rest-smile': require('../../assets/sketch/mask-dark-03-chin-rest-smile.png'),
  '04-serene-closeup': require('../../assets/sketch/mask-dark-04-serene-closeup.png'),
  '05-radiant-joy': require('../../assets/sketch/mask-dark-05-radiant-joy.png'),
  '06-contemplative-hand': require('../../assets/sketch/mask-dark-06-contemplative-hand.png'),
  '07-lingam-darshan': require('../../assets/sketch/mask-dark-07-lingam-darshan.png'),
  '08-abhaya-letter': require('../../assets/sketch/mask-dark-08-abhaya-letter.png'),
  '09-walking-shadow': require('../../assets/sketch/mask-dark-09-walking-shadow.png'),
  '10-young-sai-standing': require('../../assets/sketch/mask-dark-10-young-sai-standing.png'),
  '11-blessing-smile-closeup': require('../../assets/sketch/mask-dark-11-blessing-smile-closeup.png'),
  '12-serene-listening': require('../../assets/sketch/mask-dark-12-serene-listening.png'),
  '13-ecstatic-bhajan': require('../../assets/sketch/mask-dark-13-ecstatic-bhajan.png'),
  '14-silence-contemplation': require('../../assets/sketch/mask-dark-14-silence-contemplation.png'),
};
