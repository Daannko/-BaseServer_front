/** Typos replaced with one fixed word. Only strings that are no word in English
 *  or Polish belong here: the notes hold both languages. */
export const TYPOS: ReadonlyMap<string, string> = new Map(
  `
cna can|acces access|accross across|acn can|adn and|adress address|agian again|agin again
agressive aggressive|ahve have|ajust adjust|allready already|alos also|alot a lot|alreayd already
alredy already|alwasy always|alwyas always|amke make|amoutn amount|arent aren't|aslo also
aslways always|attribut attribute|avaible available|availabe available|basicly basically
bcause because|beacuse because|becasue because|becaus because|becouse because|becuase because
beetween between|beetwen between|befor before|beleive believe|belive believe|beofre before
betweeen between|betwen between|bewteen between|boolaen boolean|btween between|buisness business
bussiness business|calss class|casue cause|catagory category|cathc catch|chagne change
chnage change|chnages changes|claass class|clas class|collegue colleague|coloumn column
colum column|colunm column|comming coming|commited committed|contian contain|controll control
coudl could|couldnt couldn't|coulmn column|craete create|creat create|cretae create|cuold could
currenty currently|defautl default|definately definitely|definitly definitely
dependancy dependency|desgin design|didnt didn't|differant different|difrent different
disabel disable|doens't doesn't|does'nt doesn't|doesnt doesn't|dont don't|dosent doesn't
dosnt doesn't|eahc each|enabel enable|enble enable|eqauls equals|equels equals|eveyr every
evry every|exectue execute|existance existence|extention extension|finaly finally|firts first
foudn found|freind friend|frist first|functoin function|gaurd guard|giev give|grammer grammar
gvie give|hadnt hadn't|haev have|hasnt hasn't|havent haven't|heigth height|hieght height
higer higher|howevr however|htat that|hte the|htem them|hten then|htey they|hvae have|hwich which
hwo how|i'd I'd|i'll I'll|i'm I'm|i've I've|importnat important|inculde include
independant independent|inheritence inheritance|inital initial|interfcae interface
interupt interrupt|intial initial|intrested interested|isnt isn't|iwth with|jstu just|jsut just
knowlegde knowledge|knwo know|konw know|langague language|legnth length|lenght length
lentgh length|liek like|lileke like|litle little|littel little|maek make|maintainance maintenance
makign making|manageble manageable|mcuh much|mehtod method|memroy memory|methdo method
metohd method|minumum minimum|mkae make|modifiy modify|moer more|mroe more|msot most|muhc much
multipel multiple|neccesary necessary|necessery necessary|noticable noticeable|nto not
nubmer number|numbre number|numebr number|obejct object|objcet object|obvoius obvious
occurance occurrence|occured occurred|occuring occurring|ofr for|ohter other|olny only|onyl only
operater operator|opportunty opportunity|opption option|optoin option|otehr other|ouput output
outptu output|oyu you|packege package|paremeter parameter|peopel people|permanant permanent
persistant persistent|poeple people|polymorphsim polymorphism|possibel possible
preceeding preceding|prefered preferred|primative primitive|probabl probably|probelm problem
problme problem|procces process|proccess process|pubilc public|publci public|pyhton python
questoin question|realy really|reccomend recommend|recieve receive|recieved received
reciever receiver|recursivly recursively|referance reference|refered referred|refering referring
relevent relevant|repalce replace|responsability responsibility|responsable responsible
resposne response|retrun return|retunr return|reutrn return|rnu run|runing running|saem same
sechdule schedule|seperate separate|seperated separated|seperately separately|seperator separator
servcie service|shcema schema|shoud should|shoudl should|shoul should|shouldnt shouldn't
shuold should|sitll still|smae same|sonething something|staitc static|stirng string|stlil still
strign string|sttaic static|succes success|successfull successful|sucess success|sumary summary
supress suppress|swithc switch|swtich switch|synatx syntax|sysetm system|sytem system|taht that
teh the|tehm them|tehn then|tehre there|tehy they|temperary temporary|thats that's|theres there's
theri their|theyre they're|thier their|thign thing|thigns things|thne then|thnig thing
thorugh through|thouhg though|threshhold threshold|throgh through|throuhg through|thsi this
thta that|thye they|tihs this|todya today|tommorow tomorrow|tommorrow tomorrow|tomorow tomorrow
tpye type|transfered transferred|trhough through|truely truly|tyep type|typw type|udpate update
uisng using|unitl until|unkown unknown|untill until|upadte update|usefull useful|useing using
usign using|usualy usually|valeu value|variabel variable|vaule value|veyr very|vlaue value
vrey very|waht what|wasnt wasn't|wdith width|wehn when|weigth weight|werent weren't|whcih which
wheer where|wheter whether|whethr whether|whihc which|whitout without|whne when|wich which
widht width|wierd weird|wiht with|wirte write|withuot without|wnat want|wokr work|workign working
woudl would|wouild would|wouldnt wouldn't|wriet write|writen written|writting writing|wrok work
wuold would|yoru your|youre you're|yuo you|yuor your`
    .trim()
    .split(/[|\n]/)
    .map((entry) => entry.split(/ (.*)/, 2) as [string, string]),
);

/** Longer words in which any single slip is corrected. */
export const LONG_WORDS: readonly string[] = `
absolutely abstract abstraction accessible according accumulate additional advantage algorithm
algorithms alternative application applications approach appropriate architecture argument
arguments assignment asynchronous attribute attributes authentication authorization automatically
available beginning behavior boolean building calculate calculation capacity category certificate
challenge character characters checked collection collections combination command comments
communication comparable comparator comparison compile compiled compiler complete completely
complex component components computer concrete concurrency concurrent condition conditional
conditions configuration configure connection consider constant constants constructor constructors
container contains continue control conversion convert correct correctly currently database
declaration declare declared decrement default definition delegate dependencies dependency
deployment describe description destination development difference differences different difficult
directory disable discussion document documentation duplicate dynamic dynamically effective
efficient element elements encapsulation enumeration environment equivalent especially evaluate
evaluated everything exactly example examples exception exceptions execute executed execution
existing experiment explanation explicit explicitly expression expressions extension feature
features following framework frequently function functional functionality functions garbage
general generate generated generation generic generics however identifier immediately immutable
implement implementation implementations implemented implements implicit implicitly important
improvement increment independent individual information inheritance inherited initialization
initialize initialized instance instances instead instruction integer interesting interface
interfaces internal interpreter iteration iterator keyboard knowledge language languages library
literal maintenance management maximum mechanism message messages methods minimum modification
modifier modifiers multiple mutable necessary network normally notification numbers objects
occurrence operation operations operator operators optional organization original overloading
overridden override overriding package packages parameter parameters particular performance
permission polymorphism position positions possibility possible precedence prevent previous
primitive primitives principle private probably problem problems processing processor production
program programming project properties property protected provide provided question questions
recommend recommended recursion recursive redesign reference references regular relationship
remember repository represent representation requirement requirements resource resources response
responsibility responsible runtime schedule section sections security separate separately sequence
service services several similar software solution something sometimes special specific
specification specified standard statement statements storage strategy strings structure
structures subclass subclasses successful successfully superclass support supported
synchronization synchronized technology temporary therefore threads together transaction
transactions transform transition understand understanding unfortunately unnecessary usually
validation variable variables version versions virtual visibility whatever whenever without
yesterday yourself`
  .trim()
  .split(/\s+/);

/** Real words one slip away from a word above, so never corrected. */
export const REAL_WORDS: ReadonlySet<string> = new Set(
  `
alterative compete complied complier covert dependences diable excerption excerptions exiting
explantation garage impalement impalements instancies messuage messuages minium multipole mutabile
pervious pogram possibile principale procesor referentce stings
suport treads`
    .trim()
    .split(/\s+/),
);
