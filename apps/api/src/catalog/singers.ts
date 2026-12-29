/**
 * Who sings, from the names in a title or an artist string. No Node imports: the web app uses it too (the song
 * page shows the singer’s version before the song has been analysed).
 */
/**
 * Well-known film singers, so the artist can be found in a title and duet detection knows which
 * voices to expect. Not exhaustive: unknown singers fall back to the uploader and to pitch alone.
 */
const MALE_SINGERS = [
  'Arijit Singh', 'Atif Aslam', 'Sonu Nigam', 'Kishore Kumar', 'Mohammed Rafi', 'Mohd Rafi', 'Mukesh', 'Udit Narayan',
  'Kumar Sanu', 'Jubin Nautiyal', 'KK', 'Shaan', 'Armaan Malik', 'Darshan Raval', 'Mohit Chauhan', 'Rahat Fateh Ali Khan',
  'Nusrat Fateh Ali Khan', 'Vishal Dadlani', 'Shankar Mahadevan', 'Javed Ali',
  'Sachet Tandon', 'B Praak', 'Diljit Dosanjh', 'Guru Randhawa', 'Mika Singh', 'Kailash Kher', 'Papon', 'Ankit Tiwari',
  'Vishal Mishra', 'Sukhwinder Singh', 'Lucky Ali', 'Jagjit Singh', 'Ghulam Ali', 'Mehdi Hassan',
  'Pankaj Udhas', 'Hariharan', 'Roop Kumar Rathod', 'Abhijeet', 'Abhijeet Bhattacharya', 'Kunal Ganjawala', 'Benny Dayal',
  'Yo Yo Honey Singh', 'Honey Singh', 'Badshah', 'AP Dhillon', 'Anuv Jain', 'Prateek Kuhad',
  'Stebin Ben', 'Raghav Chaitanya', 'Javed Bashir', 'Mohammed Irfan', 'Altamash Faridi',
  'Nakash Aziz', 'Dev Negi', 'Amit Mishra', 'Arman Malik', 'Shafqat Amanat Ali', 'Kamaal Khan', 'Manna Dey', 'Hemant Kumar',
  'Talat Mahmood', 'Suresh Wadkar', 'Sidhu Moose Wala', 'Karan Aujla', 'Ammy Virk', 'Gurdas Maan',
];
const FEMALE_SINGERS = [
  'Shreya Ghoshal', 'Lata Mangeshkar', 'Asha Bhosle', 'Alka Yagnik', 'Sunidhi Chauhan', 'Neha Kakkar', 'Palak Muchhal',
  'Tulsi Kumar', 'Parampara Tandon', 'Parampara Thakur', 'Shilpa Rao', 'Monali Thakur', 'Asees Kaur', 'Dhvani Bhanushali',
  'Jonita Gandhi', 'Nikhita Gandhi', 'Kavita Krishnamurthy', 'Kavita Krishnamurti', 'Anuradha Paudwal', 'Sadhana Sargam',
  'Kanika Kapoor', 'Neeti Mohan', 'Shalmali Kholgade', 'Harshdeep Kaur', 'Antara Mitra', 'Akasa Singh', 'Prakriti Kakar',
  'Sukriti Kakar', 'Jasleen Royal', 'Rekha Bhardwaj', 'Kavita Seth', 'Geeta Dutt', 'Shamshad Begum', 'Suman Kalyanpur',
  'Hema Sardesai', 'Richa Sharma', 'Mahalakshmi Iyer', 'Shweta Mohan', 'Chinmayi', 'Chinmayi Sripaada', 'Madhushree',
  'Sanah Moidutty', 'Arunita Kanjilal', 'Sona Mohapatra', 'Mamta Sharma', 'Nooran Sisters', 'Shashaa Tirupati', 'Zara Khan',
];

export const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const SINGERS = [
  ...MALE_SINGERS.map((name) => ({ name, gender: 'male' as const })),
  ...FEMALE_SINGERS.map((name) => ({ name, gender: 'female' as const })),
]
  // Longest first, so "Abhijeet Bhattacharya" wins over "Abhijeet".
  .sort((a, b) => b.name.length - a.name.length)
  .map((s) => ({ ...s, re: new RegExp(`(^|[^\\p{L}])${escapeRe(s.name).replace(/\\\.\s*|\s+/g, '[.\\s]*')}(?=$|[^\\p{L}])`, 'iu') }));

export interface SingersFound {
  /** Canonical names in the order they appear. */
  names: string[];
  genders: ('male' | 'female')[];
}

/** Known singers named in `text` (a video title, an artist string). */
export function singersIn(text: string): SingersFound {
  let rest = ` ${text} `;
  const found: { name: string; gender: 'male' | 'female'; at: number }[] = [];
  for (const s of SINGERS) {
    const m = s.re.exec(rest);
    if (!m) continue;
    found.push({ name: s.name, gender: s.gender, at: m.index });
    rest = rest.slice(0, m.index) + ' '.repeat(m[0].length) + rest.slice(m.index + m[0].length);
  }
  found.sort((a, b) => a.at - b.at);
  return { names: found.map((f) => f.name), genders: [...new Set(found.map((f) => f.gender))] };
}
