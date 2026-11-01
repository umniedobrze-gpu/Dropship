import { loadFont } from '@remotion/google-fonts/Montserrat';

// latin-ext covers Polish diacritics (ą ę ł ż ź ć ń ó ś).
export const { fontFamily } = loadFont('normal', { weights: ['700', '800', '900'], subsets: ['latin', 'latin-ext'] });
