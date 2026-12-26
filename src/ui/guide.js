const pages = [
  ['첫 출정', '광장 여관의 특식 정찬(35G)은 처음 세 전투에 보호막 18을 더해 줘. 처음에는 기본 전투로 B1F에 들어가 봐.\n\n밝은 방을 누르면 길을 따라 이동해. 레버는 잠긴 지름길을 열어 줘. 수문장을 꺾으면 다음 층이 열려!'],
  ['첫 전투', '매 턴 기본 행동력은 2야. 위상 결계로 큰 공격을 막고, 적이 마법을 반사하면 마력 칼날을 써 봐. HP가 35 이상 줄면 아이템에서 포션을 마셔.\n\n전술 전투에서는 적의 다음 행동을 보고 공격 방식을 섞어 자세를 무너뜨려. 같은 공격을 반복하면 위력이 줄어.\n\n독안개·과전류·소각 구역에선 AP를 1 이상 남기면 보류로 필드 효과 한 번을 막을 수 있어. 그냥 끝내려면 적 정보 ⓘ를 눌러 봐.'],
  ['귀환과 정비', '도시로 귀환하면 얻은 보상과 최고 탐사율은 남아. 다음 출정엔 길이 달라져. 여관에서 회복하고 감정소에서 유물을 열어 봐.\n\n공방에서 같은 부위 장비를 재료로 써서 품질과 레벨을 올리거나 강화와 수식어를 옮길 수 있어. 아끼는 장비는 가방에서 잠가 둬!'],
  ['술식과 저장', '마법 도서관에서 해독할 술식을 고르거나 스킬북을 추적해. 책은 도시에서 가방을 열어 읽어. 이끼 포자 다음에 도화선을 쓰면 연계로 더 세져!\n\n기기를 옮길 때는 전투가 끝난 뒤 시스템에서 코드를 복사해. 새 기기에서 코드 칸을 비우고 붙여 넣은 다음 불러오면 돼.'],
];

export function openGuide(modal, page = 0) {
  const [title, body] = pages[page];
  const choices = [];
  if (page + 1 < pages.length) choices.push({label: '다음 · ' + pages[page+1][0], cls:'btn-gold', onSelect: () => openGuide(modal, page+1)});
  if (page) choices.push({label: '← ' + pages[page-1][0], onSelect: () => openGuide(modal, page-1)});
  choices.push({label: '닫기'});
  modal.open(title + '  ·  ' + (page + 1) + '/' + pages.length, body, choices);
}
