import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergePersonReading, readPersonWords, type PersonReading } from './dedication-read.ts';

const is = (text: string, want: Partial<PersonReading>) => {
  const got = readPersonWords(text);
  for (const [key, value] of Object.entries(want)) assert.equal(got[key as keyof PersonReading], value, `${key} in: ${text}`);
};

test('readPersonWords: a Hinglish idea with everything in it', () => {
  is('Meri maa Sunita ka 50th birthday hai, unhe purane gaane aur chai pasand hai. English mein likhna. Main Rahul hoon.', {
    name: 'Sunita',
    relation: 'maa',
    occasion: 'birthday',
    from: 'Rahul',
    language: 'english',
  });
});

test('readPersonWords: names marked in English', () => {
  is('my sister Riya is getting married next month', { name: 'Riya', relation: 'sister', occasion: 'wedding' });
  is('For Asha, who taught us all to sing', { name: 'Asha' });
  is("Kabir's birthday is on Sunday, he is my childhood best friend", { name: 'Kabir', relation: 'childhood best friend', occasion: 'birthday' });
  is('Neha is my wife. Our anniversary is coming.', { name: 'Neha', relation: 'wife', occasion: 'anniversary' });
  is("Our teacher's name is Mrs. Kapoor, she retires this week", { name: 'Mrs Kapoor', occasion: 'farewell' });
  is('Farewell for Sharma ji, our senior', { name: 'Sharma ji', relation: 'senior', occasion: 'farewell' });
  is('A thank you to my friend. I am Priya.', { name: '', from: 'Priya', occasion: 'thanks' });
});

test('readPersonWords: names marked in Hindi and Hinglish', () => {
  is('priya ke liye ek shayari, from Amit', { name: 'Priya', from: 'Amit' });
  is('Amit ki taraf se Neha ke liye', { name: 'Neha', from: 'Amit' });
  is('unka naam Kavita hai', { name: 'Kavita' });
  is('mere dost rahul ka janamdin hai', { name: 'Rahul', relation: 'dost', occasion: 'birthday' });
  is('मेरी माँ सुनीता का जन्मदिन है', { name: 'सुनीता', relation: 'माँ', occasion: 'birthday', language: 'hindi' });
  is('राहुल के लिए, मेरा पक्का दोस्त', { name: 'राहुल', relation: 'पक्का दोस्त' });
});

test('readPersonWords: birthdays and wishes', () => {
  is('aaj riya ka 25th birthday hai', { name: 'Riya', occasion: 'birthday' });
  is('आज सुनीता का 50वां जन्मदिन है', { name: 'सुनीता', occasion: 'birthday' });
  is('Happy birthday Riya', { name: 'Riya' });
  is('Neha Sharma ka janam din', { name: 'Neha Sharma' });
  is('Riya turns 30 tomorrow', { name: 'Riya' });
  is('Gupta ji ki retirement party', { name: 'Gupta ji', occasion: 'farewell' });
  is('A shayari for mom from Rahul', { name: '', relation: 'mom', from: 'Rahul' });
});

test('readPersonWords: no name is not made up', () => {
  for (const text of [
    'her name means joy to all of us',
    'She is from Delhi.',
    'usne sabka naam roshan kiya, ab farewell hai',
    'Let’s party for her birthday',
    'Hamari company ki 10th anniversary',
    'is saal ka birthday khaas hai',
    'meri maa bahut pyari hai, sabka khayal rakhti hai',
    'papa ko gaye ek saal ho gaya, unki chappal dekh kar rona aa gaya',
    'मेरी माँ घर की रौनक है',
    'Song for my mom’s birthday',
    'A wish for Diwali, for everyone at Office',
    'She has been with me through every hard year',
    'main bahut khush hoon, shaadi ke liye gaana chahiye',
    'mera naam Arjun hai aur ye mere papa ke liye hai',
  ]) {
    assert.equal(readPersonWords(text).name, '', text);
    assert.notEqual(readPersonWords(text).from, 'Delhi', text);
  }
});

test('mergePersonReading: the server’s reading stays while its words do', () => {
  const read = { details: 'Sunita madam taught me maths', reading: { name: 'Sunita', relation: 'teacher', occasion: 'thanks' as const, from: '', language: 'english' as const } };
  assert.deepEqual(mergePersonReading(read.details, read), read.reading);
  // Typed on: all of it stays.
  assert.deepEqual(mergePersonReading(`${read.details} in school`, read), read.reading);
  // Rewritten: the name is still there; "teacher" was the server's word, not theirs, so the quick one shows.
  const rewritten = mergePersonReading('In school Sunita madam taught me maths', read);
  assert.equal(rewritten.name, 'Sunita');
  assert.equal(rewritten.relation, 'madam');
  assert.equal(rewritten.occasion, 'thanks');
  // Other words about someone else: nothing of the old name is left, and a new one is read.
  assert.equal(mergePersonReading('Asha ke liye', read).name, 'Asha');
  assert.equal(mergePersonReading('meri maa ke liye', read).name, '');
});

test('mergePersonReading: without the server it is the quick reading, and the writer is not the person', () => {
  assert.deepEqual(mergePersonReading('priya ke liye', null), readPersonWords('priya ke liye'));
  const said = { details: 'mera naam Rahul hai', reading: { name: 'Rahul', relation: '', occasion: null, from: 'Rahul', language: null } };
  assert.equal(mergePersonReading(said.details, said).name, '');
});

test('readPersonWords: nothing to read', () => {
  is('', { name: '', relation: '', occasion: null, from: '', language: null });
});
