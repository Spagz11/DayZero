export const FIRST_NAMES = [
  'Pavel', 'Ivan', 'Dmitri', 'Sergei', 'Alexei', 'Nikolai', 'Mikhail', 'Yuri', 'Oleg', 'Andrei',
  'Viktor', 'Boris', 'Grigori', 'Konstantin', 'Leonid', 'Roman', 'Stanislav', 'Timur', 'Vadim', 'Yegor',
  'Anya', 'Olga', 'Natasha', 'Irina', 'Svetlana', 'Katya', 'Marina', 'Tatiana', 'Vera', 'Yelena',
  'Lyudmila', 'Galina', 'Daria', 'Polina', 'Zoya', 'Nadia', 'Ksenia', 'Larisa', 'Alina', 'Milena',
  'Artyom', 'Bogdan', 'Fyodor', 'Gleb', 'Kirill', 'Maxim', 'Pyotr', 'Semyon', 'Taras', 'Zakhar',
];

export const SURNAMES = [
  'Volkov', 'Morozov', 'Sokolov', 'Petrov', 'Kuznetsov', 'Orlov', 'Belov', 'Zaitsev', 'Lebedev', 'Kozlov',
  'Novikov', 'Pavlov', 'Romanov', 'Smirnov', 'Fedorov', 'Gusev', 'Karpov', 'Melnik', 'Shevchenko', 'Bondar',
  'Tkachenko', 'Kovalenko', 'Lysenko', 'Moroz', 'Savchenko', 'Rudenko', 'Grachev', 'Titov', 'Vlasov', 'Zhukov',
];

const FEMALE = new Set([
  'Anya', 'Olga', 'Natasha', 'Irina', 'Svetlana', 'Katya', 'Marina', 'Tatiana', 'Vera', 'Yelena',
  'Lyudmila', 'Galina', 'Daria', 'Polina', 'Zoya', 'Nadia', 'Ksenia', 'Larisa', 'Alina', 'Milena',
]);

export function surnameFor(first: string, sur: string) {
  if (!FEMALE.has(first)) return sur;
  if (/ov$|ev$|in$/.test(sur)) return sur + 'a';
  return sur;
}
