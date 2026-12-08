import { createClient } from '@supabase/supabase-js';

// Se leen de .env (ver .env.example). Astro expone al navegador las variables PUBLIC_*.
const supabaseUrl = import.meta.env.PUBLIC_SUPABASE_URL;
const supabaseKey = import.meta.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error('Faltan PUBLIC_SUPABASE_URL y/o PUBLIC_SUPABASE_PUBLISHABLE_KEY en el archivo .env');
}

export const supabase = createClient(supabaseUrl, supabaseKey);
