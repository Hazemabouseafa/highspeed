import 'react';

declare module 'react' {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  interface SVGAttributes<T> {
    dir?: 'ltr' | 'rtl' | 'auto';
  }
}
