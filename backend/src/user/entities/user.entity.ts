import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';
import pagination from "mongoose-paginate-v2"
export enum UserType {
  ADMIN = 'admin',
  EDITOR = 'editor',
  SEO = 'seo',
  BLOG = 'blog',
  MANAGER = 'manager',
  USER = 'user',

}
export type UserDocument = HydratedDocument<User>;
@Schema({ timestamps: true ,autoIndex: true,virtuals:true})
export class User {

    @Prop({required:true})
    name:string
    @Prop()
    userId:string

    @Prop({default:true})
    isPublished:boolean;

    @Prop({default:false})
    isPublishFromAdmin:boolean;

    @Prop({type: String, enum: UserType, default: UserType.USER})
    role:UserType

    @Prop({type:[String],default:[]})
    dashboardPermissions:string[];

    @Prop()
    email:string
    @Prop({ type: String })
    phoneNumber?: string | null;

    @Prop()
    whatsapp?:string;

    @Prop()
    password:string;

    @Prop()
    gender:string; // will be enum

    @Prop()
    maritalStatus:string; // will be enum

    @Prop()
    age:number // will be slider enum
    @Prop({type:String})
    dateOfBirth?:string;
    @Prop()
    bloodGroup:string 
    @Prop()
    weight:number 
    
    @Prop()
    nationality:string
    @Prop() residenceCountry?:string;


    @Prop({default:false})
    isOtpVerified:boolean

    @Prop()
    otpNumber:string;
    @Prop()
    otpValidatedAt:Date;

    @Prop()
    isSubscriber:boolean
    // All-time manual count of agency recommendations delivered offline.
    // Separate from Premium assisted credits and preserved across renewals.
    @Prop({type:Number,default:0}) offlineRecommendations:number;
    @Prop({type:Object})
    premiumService?:{
      source?:'eps'|'bkash'|'zinipay'|'admin';stage?:string;startedAt?:Date;expiresAt?:Date;
      assistedAllowance?:number;assistedUsed?:number;includedConnections?:number;
      baseFee?:number;serviceCharge?:number;updatedAt?:Date;adminNotes?:string;
    };
    @Prop({default:0})
    numberOfConnections:number



    @Prop({default:false}) isPhoneVerified:boolean;
    @Prop({default:false}) isEmailVerified:boolean;
    @Prop({default:0}) authVersion:number;
    @Prop({default:'draft'}) biodataStatus:string;
    @Prop() submittedAt?:Date;
    @Prop() deletedAt?:Date;
    @Prop({default:'pending'}) verificationStatus:string;
    @Prop() statusReason:string;
    @Prop() fatherName:string;
    @Prop() motherName:string;
    @Prop() guardianPhone:string;
    @Prop({default:0}) draftStep:number;
    @Prop() draftSavedAt:Date;
    // Admin-only, revisioned cache of the live Dynamic Question Builder progress.
    @Prop({type:Number}) completionPercentage?:number;
    @Prop({type:Number}) completionRequiredCount?:number;
    @Prop({type:Number}) completionAnsweredCount?:number;
    @Prop({type:Number,index:true}) completionSchemaRevision?:number;
    @Prop({default:false}) deletionRequested:boolean;
    @Prop({default:0}) profileViews:number;
    @Prop({default:0}) profileInterests:number;
    @Prop({default:0}) profileContactRequests:number;
    @Prop({type:[Object],default:[]}) connectionAdjustments:any[];
    @Prop({type:[Object],default:[]}) connectionUnlocks:any[];
    @Prop({type:[Object],default:[]}) connectionGrants:any[];
    @Prop({type:[String],default:[]}) creditedPaymentIds:string[];
    // up those for the account creation 

     @Prop({type:Object})
     address?:{
        presentAddress:string, 
        permanentAddress:string
        district:string, // will be enum
        upazila:string; // will be enum
        cityCorporation?:string;
        area?:string;
        extraInfo:string
     }

     @Prop({type:Object})
     educationInfo?:{
        educationMethod:string, // will be enum
        highestEducation:string,
        highestEducationBoard:string,
        highestEducationGroup:string,
        highestEducationPassingYear:string,
        currentlyDoingHightEducation:boolean,
        sSCPassingYear:string
        sSCPassingGroup:string;
        sSCResult:string;
        hSCPassingYear:string;
        hSCPassingGroup:string;
        hSCResult:string

        educationBackground:string
    }

   @Prop({type:Object})
    familyInfo?:{
        isFatherAlive:boolean,
        fathersProfession:string,
        isMotherAlive:boolean,
        mothersProfession:string,
        brotherCount:string,
        brotherInformation:string;
        sisterCount:string,
        sisterInformation:string;
        familyFinancial:string; //  will be enum
        familyAssetDetails:string;
        familyReligiousCondition:string;



    }
    @Prop({type:Object})
    personalInformation?:{
        outsideClothes:string;
        womenNiqbYear:string;
        manBeard:string;
        manClothAboveAnkels:boolean;
        prayerFiverTimeFrom:string;
        MissPrayerTime:string;
        maharaNonMahram:string;
        reciteQuran:string;
        fiqhFollow:string; //enum will be
        digitalMedia:string;
        mentalOrPhysicalIssue:string;
        specialWorkOfDeen:string;
        majarBeliveStatus:string;
        islamicBookName:string;
        islamicScholarsName:string;
        extraInfoHobby:string;
        height:number; // will be slider withNumber
        skinTone:string; // will be enum
        islamicStudy:string; // will be enum
        physicalStructure:string;

    }

   @Prop({type:Object})
    occupational?:{
        profession:string;
        workingDetails:string;
        salary:string;
    }

    @Prop({type:Object})
   marriageInformationWomen?:{
     isGuardiansAgreed:boolean;
     jobAfterMarriage:string;
     studyAfterMarriage:string;
     thoughtsOnMarriage:string;
     //new option
       polygamyConsentOptions: string;
  caringforChildren: string;
  childCustody: string;

   }  
    @Prop({type:Object})
   marriageInformationMan?:{
     isGuardiansAgreed:boolean;
     wifeVailAfterMarriage:string;
     allowWifeStudyAfterMarriage:string;
     wifeJobAfterMarriage:string;
     livingPlaceAfterMarriage:string;
     expectedAnyGiftFromMarriage:string;
     thoughtsOnMarriage:string;

   }  

 @Prop({type:Object})
   expectedLifePartner?:{
    age:string;
    complexion:string;
    height:string;
    education:string;
    district:string;
    upazila:string;
   maritalStatus:string;
   profession:string;
    financialCondition:string;
    expectedQuality:string;
   }
   @Prop({type:Object})
   pledge?:{
    youGordianKnowsThis:boolean;
    allTheInformationTrue:boolean;
    anyMisInformationWeAreNotKnowing:boolean;
  
   }
   @Prop({
  type: Map,
  of: String,
  default: {}
})
customFields?: Map<string, string>;

@Prop({type: Object, default: {}})
dynamicAnswers?: Record<string, unknown>;


@Prop()
howYouWannaGetMarried :string
@Prop()
isPdfSend :boolean;
}

export const UserSchema = SchemaFactory.createForClass(User);
UserSchema.index(
  { phoneNumber: 1 },
  {
    name: 'phoneNumber_1',
    unique: true,
    partialFilterExpression: {
      phoneNumber: { $type: 'string' },
    },
  },
);

UserSchema.index({ 
  name: 'text',
  email: 'text',
  userId:"text",

  phoneNumber:"text",
  whatsapp:"text",
  'address.presentAddress': 'text',
  'address.district': 'text',
  'address.upazila': 'text',
  'occupational.profession': 'text',
  'educationInfo.highestEducation': 'text'
}, {
  name: 'user_text_search',
  weights: {
    name: 10,              // Most important
    email: 5,
    userId: 8,
    phoneNumber:5,
    whatsapp:5,
    

    'occupational.profession': 5,
    'address.district': 3,
    'address.upazila': 3,
    'educationInfo.highestEducation': 3,
    'address.presentAddress': 2
  }
});


